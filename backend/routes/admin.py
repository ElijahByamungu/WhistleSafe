"""
backend/routes/admin.py — Journalist admin endpoints (token-protected).

These endpoints let the journalist view submission metadata and post replies
via HTTP rather than the CLI — useful when the DB is on the server and
copying it offline is impractical.

Protected by a bearer token set in the WHISTLESAFE_ADMIN_TOKEN env var.
If the env var is not set, all admin routes return 503 (disabled).

NOTE: These endpoints return metadata only — never ciphertext. Decryption
always happens offline via journalist-cli/decrypt.py.
"""

import os
import sqlite3

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel

from backend.database import add_reply, get_all_submissions, get_db, get_reply

router = APIRouter()

# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

_ADMIN_TOKEN = os.environ.get("WHISTLESAFE_ADMIN_TOKEN", "").strip()


def _require_auth(authorization: str = Header(default="")):
    if not _ADMIN_TOKEN:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin endpoints are disabled (WHISTLESAFE_ADMIN_TOKEN not set).",
        )
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or token != _ADMIN_TOKEN:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing admin token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def db_session():
    with get_db() as conn:
        yield conn


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------

class SubmissionSummary(BaseModel):
    id: int
    codename: str
    created_at: str
    status: str
    has_files: bool
    has_reply: bool


class ReplyRequest(BaseModel):
    message: str


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get(
    "/submissions",
    response_model=list[SubmissionSummary],
    dependencies=[Depends(_require_auth)],
)
async def list_submissions(conn: sqlite3.Connection = Depends(db_session)):
    """
    Return metadata for all submissions, newest first.
    Ciphertext is never included — decryption is offline only.
    """
    rows = get_all_submissions(conn)
    result = []
    for r in rows:
        reply = get_reply(conn, r["id"])
        result.append(SubmissionSummary(
            id=r["id"],
            codename=r["codename"],
            created_at=r["created_at"],
            status=r["status"],
            has_files=bool(r["has_files"]),
            has_reply=reply is not None,
        ))
    return result


@router.get(
    "/submission/{codename}",
    dependencies=[Depends(_require_auth)],
)
async def get_submission_detail(
    codename: str,
    conn: sqlite3.Connection = Depends(db_session),
):
    """Return full submission including ciphertext for client-side decryption."""
    row = conn.execute(
        "SELECT * FROM submissions WHERE codename = ?", (codename,)
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Submission not found.")
    reply = get_reply(conn, row["id"])
    return {
        "id": row["id"],
        "codename": row["codename"],
        "ciphertext": row["ciphertext"],
        "has_files": bool(row["has_files"]),
        "created_at": row["created_at"],
        "status": row["status"],
        "reply": reply["message"] if reply else None,
    }


@router.post(
    "/reply/{codename}",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_require_auth)],
)
async def post_reply(
    codename: str,
    body: ReplyRequest,
    conn: sqlite3.Connection = Depends(db_session),
):
    """Add a journalist reply for the source to read on their return visit."""
    row = conn.execute(
        "SELECT id FROM submissions WHERE codename = ?", (codename,)
    ).fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No submission with codename: {codename}",
        )

    message = body.message.strip()
    if not message:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Reply message cannot be empty.",
        )

    add_reply(conn, row["id"], message)
    return {"detail": "Reply saved."}
