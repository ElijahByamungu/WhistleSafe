"""
backend/routes/retrieve.py — POST /api/status

Source-facing endpoint. The source returns with their codename + passphrase
to check whether the journalist has read their submission or sent a reply.

POST (not GET) so the credentials never appear in URLs, logs, or browser history.
"""

import functools
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator

from backend.crypto import hash_passphrase, verify_passphrase
from backend.database import get_db, get_reply, get_submission_by_codename
from backend.routes.submit import db_session

router = APIRouter()

# ---------------------------------------------------------------------------
# Timing-attack defence
#
# If we return instantly for "codename not found" but wait ~300 ms for bcrypt
# on "wrong passphrase", an attacker measures the difference and enumerates
# valid codenames. Fix: always run bcrypt, even for missing codenames.
#
# The dummy hash is computed once at first call and cached for the process
# lifetime.  The cost is one bcrypt verify (~300 ms) per request where the
# codename does not exist — acceptable.
# ---------------------------------------------------------------------------

@functools.lru_cache(maxsize=1)
def _dummy_hash() -> str:
    """Pre-compute a bcrypt hash used only to waste time for unknown codenames."""
    return hash_passphrase("WhistleSafe-dummy-timing-placeholder-never-matches")


def _authenticate(
    conn: sqlite3.Connection,
    codename: str,
    passphrase: str,
) -> sqlite3.Row:
    """
    Look up the submission and verify the passphrase.

    Always takes approximately bcrypt-verify time regardless of whether the
    codename exists — prevents timing-based codename enumeration.

    Returns the submission row on success.
    Raises HTTP 401 on any failure (codename missing or wrong passphrase).
    """
    row = get_submission_by_codename(conn, codename)

    if row is None:
        # Codename not found — run bcrypt anyway to equalise response time.
        verify_passphrase(passphrase, _dummy_hash())
        _fail()

    if not verify_passphrase(passphrase, row["passphrase_hash"]):
        _fail()

    return row


def _fail():
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid codename or passphrase.",
    )


# ---------------------------------------------------------------------------
# Request / response models
# ---------------------------------------------------------------------------

class StatusRequest(BaseModel):
    codename: str
    passphrase: str

    @field_validator("codename")
    @classmethod
    def clean_codename(cls, v: str) -> str:
        # Normalise whitespace; codenames are always lowercase-word-word-word.
        return v.strip().lower()

    @field_validator("passphrase")
    @classmethod
    def check_passphrase(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Passphrase must not be empty")
        if len(v) > 1_000:
            raise ValueError("Passphrase is too long")
        return v


class StatusResponse(BaseModel):
    status: str         # 'new' | 'read' | 'replied'
    reply: str | None   # journalist reply text, or null if none yet


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.post(
    "/status",
    response_model=StatusResponse,
)
async def check_status(
    body: StatusRequest,
    conn: sqlite3.Connection = Depends(db_session),
):
    """
    Source checks the status of their submission and retrieves any reply.

    Credentials are verified via bcrypt. Response time is constant whether
    or not the codename exists, preventing timing-based enumeration.
    """
    row = _authenticate(conn, body.codename, body.passphrase)

    reply_row = get_reply(conn, row["id"])
    reply_text = reply_row["message"] if reply_row else None

    return StatusResponse(
        status=row["status"],
        reply=reply_text,
    )
