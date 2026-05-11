"""
backend/routes/submit.py — POST /api/submit

Accepts an end-to-end encrypted submission from the browser.
The server never sees plaintext. It stores only:
  - ciphertext (sealed box, base64)
  - bcrypt hash of the source's passphrase
  - a randomly generated codename
"""

import base64
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator

from backend.crypto import generate_codename, hash_passphrase
from backend.database import (
    add_encrypted_file,
    create_submission,
    get_db,
    get_submission_by_codename,
)

router = APIRouter()

# ---------------------------------------------------------------------------
# Limits
# ---------------------------------------------------------------------------

_MAX_CIPHERTEXT_BYTES = 1 * 1024 * 1024   # 1 MB for the message
_MAX_FILE_BYTES       = 10 * 1024 * 1024  # 10 MB per file
_MAX_FILES            = 5
_MIN_PASSPHRASE_LEN   = 8
_MAX_PASSPHRASE_LEN   = 1_000
_CODENAME_RETRIES     = 5                  # retries on the rare codename collision


# ---------------------------------------------------------------------------
# Request / response models
# ---------------------------------------------------------------------------

class EncryptedFile(BaseModel):
    name: str   # safe label only — used as filename_hint in DB
    data: str   # base64-encoded encrypted file bytes

    @field_validator("name")
    @classmethod
    def sanitize_name(cls, v: str) -> str:
        # Keep only the final filename component and strip path traversal.
        import pathlib
        safe = pathlib.PurePosixPath(v).name
        if not safe:
            raise ValueError("Invalid file name")
        # Append .enc to make it clear the file is opaque ciphertext.
        if not safe.endswith(".enc"):
            safe = safe + ".enc"
        return safe[:128]  # hard cap on label length

    @field_validator("data")
    @classmethod
    def check_file_size(cls, v: str) -> str:
        try:
            padded = v + "=" * (-len(v) % 4)
            decoded = base64.urlsafe_b64decode(padded)
        except Exception:
            raise ValueError("File data is not valid base64")
        if len(decoded) == 0:
            raise ValueError("File is empty")
        if len(decoded) > _MAX_FILE_BYTES:
            raise ValueError(f"File exceeds {_MAX_FILE_BYTES // (1024*1024)} MB limit")
        return v


class SubmitRequest(BaseModel):
    ciphertext: str              # base64 sealed box of the message
    passphrase: str              # source's passphrase — hashed immediately
    encrypted_files: list[EncryptedFile] = []

    @field_validator("ciphertext")
    @classmethod
    def check_ciphertext(cls, v: str) -> str:
        try:
            # URL-safe base64 (crypto.js uses b64urlEncode which strips padding)
            padded = v + "=" * (-len(v) % 4)
            decoded = base64.urlsafe_b64decode(padded)
        except Exception:
            raise ValueError("ciphertext is not valid base64")
        if len(decoded) == 0:
            raise ValueError("ciphertext is empty")
        if len(decoded) > _MAX_CIPHERTEXT_BYTES:
            raise ValueError(
                f"ciphertext exceeds {_MAX_CIPHERTEXT_BYTES // (1024*1024)} MB limit"
            )
        return v

    @field_validator("passphrase")
    @classmethod
    def check_passphrase(cls, v: str) -> str:
        if len(v) < _MIN_PASSPHRASE_LEN:
            raise ValueError(
                f"Passphrase must be at least {_MIN_PASSPHRASE_LEN} characters"
            )
        if len(v) > _MAX_PASSPHRASE_LEN:
            raise ValueError("Passphrase is too long")
        return v

    @field_validator("encrypted_files")
    @classmethod
    def check_file_count(cls, v: list) -> list:
        if len(v) > _MAX_FILES:
            raise ValueError(f"Maximum {_MAX_FILES} files per submission")
        return v


class SubmitResponse(BaseModel):
    codename: str


# ---------------------------------------------------------------------------
# DB dependency
# ---------------------------------------------------------------------------

def db_session():
    with get_db() as conn:
        yield conn


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.post(
    "/submit",
    response_model=SubmitResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit(
    body: SubmitRequest,
    request: Request,
    conn: sqlite3.Connection = Depends(db_session),
):
    """
    Receive an end-to-end encrypted submission.

    The server validates shape and size, but cannot read the contents.
    Returns the codename the source must save to check for replies.
    """
    if len(body.encrypted_files) > _MAX_FILES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Maximum {_MAX_FILES} files per submission",
        )

    # Hash the passphrase before touching the DB. The plaintext exists
    # in memory only for this duration.
    passphrase_hash = hash_passphrase(body.passphrase)

    # Generate a unique codename — retry on the rare collision.
    codename = None
    for _ in range(_CODENAME_RETRIES):
        candidate = generate_codename()
        if get_submission_by_codename(conn, candidate) is None:
            codename = candidate
            break

    if codename is None:
        # Astronomically unlikely — something is very wrong.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not generate a unique codename. Please try again.",
        )

    # Persist the encrypted submission.
    has_files = len(body.encrypted_files) > 0
    submission_id = create_submission(
        conn,
        codename=codename,
        passphrase_hash=passphrase_hash,
        ciphertext=body.ciphertext,
        has_files=has_files,
    )

    # Persist each encrypted file blob.
    for f in body.encrypted_files:
        padded = f.data + '=' * (-len(f.data) % 4)
        raw_bytes = base64.urlsafe_b64decode(padded)
        add_encrypted_file(conn, submission_id, f.name, raw_bytes)

    return SubmitResponse(codename=codename)
