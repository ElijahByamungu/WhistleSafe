"""
backend/database.py — SQLite schema and query layer.

No ORM. Raw sqlite3 only — minimal surface area, easy to audit.

Call `init_db()` once at startup (main.py lifespan event).
Call `get_db()` as a FastAPI dependency to get a per-request connection.
"""

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Generator

DB_PATH = Path(__file__).parent.parent / "data" / "whistlesafe.db"

# ---------------------------------------------------------------------------
# Schema
# ---------------------------------------------------------------------------

_SCHEMA = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS submissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    codename        TEXT    NOT NULL UNIQUE,
    passphrase_hash TEXT    NOT NULL,
    ciphertext      TEXT    NOT NULL,   -- base64 sealed box (message)
    has_files       INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT    NOT NULL,   -- ISO 8601 UTC
    status          TEXT    NOT NULL DEFAULT 'new'
        CHECK(status IN ('new', 'read', 'replied'))
);

CREATE TABLE IF NOT EXISTS replies (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_id   INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    message         TEXT    NOT NULL,
    created_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS encrypted_files (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_id   INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    filename_hint   TEXT,               -- safe label only (e.g. 'document.pdf.enc')
    ciphertext      BLOB    NOT NULL,   -- encrypted file bytes
    created_at      TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_submissions_codename ON submissions(codename);
CREATE INDEX IF NOT EXISTS idx_replies_submission   ON replies(submission_id);
CREATE INDEX IF NOT EXISTS idx_files_submission     ON encrypted_files(submission_id);
"""

# ---------------------------------------------------------------------------
# Connection helpers
# ---------------------------------------------------------------------------

def init_db() -> None:
    """Create tables if they don't exist. Run once at app startup."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.executescript(_SCHEMA)


@contextmanager
def get_db() -> Generator[sqlite3.Connection, None, None]:
    """
    Yield a per-request SQLite connection with row_factory set so columns
    are accessible by name (conn.row_factory = sqlite3.Row).

    Usage in FastAPI:
        def route(db = Depends(get_db)):  # use as context manager via Depends
    """
    # FastAPI can execute sync dependencies and async route handlers on
    # different threads; allow this request-scoped connection to cross threads.
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Submission queries
# ---------------------------------------------------------------------------

def create_submission(
    conn: sqlite3.Connection,
    codename: str,
    passphrase_hash: str,
    ciphertext: str,
    has_files: bool = False,
) -> int:
    """Insert a new submission. Returns the new row id."""
    cursor = conn.execute(
        """
        INSERT INTO submissions (codename, passphrase_hash, ciphertext, has_files, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (codename, passphrase_hash, ciphertext, int(has_files), _now()),
    )
    return cursor.lastrowid


def get_submission_by_codename(
    conn: sqlite3.Connection,
    codename: str,
) -> sqlite3.Row | None:
    """Return the submission row for a given codename, or None."""
    return conn.execute(
        "SELECT * FROM submissions WHERE codename = ?",
        (codename,),
    ).fetchone()


def get_all_submissions(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """Return all submissions ordered newest-first (for journalist CLI/admin)."""
    return conn.execute(
        "SELECT * FROM submissions ORDER BY created_at DESC"
    ).fetchall()


def mark_submission_read(conn: sqlite3.Connection, submission_id: int) -> None:
    """Advance status from 'new' to 'read' (does not overwrite 'replied')."""
    conn.execute(
        """
        UPDATE submissions SET status = 'read'
        WHERE id = ? AND status = 'new'
        """,
        (submission_id,),
    )


def mark_submission_replied(conn: sqlite3.Connection, submission_id: int) -> None:
    conn.execute(
        "UPDATE submissions SET status = 'replied' WHERE id = ?",
        (submission_id,),
    )


# ---------------------------------------------------------------------------
# Reply queries
# ---------------------------------------------------------------------------

def add_reply(
    conn: sqlite3.Connection,
    submission_id: int,
    message: str,
) -> int:
    """Store a journalist reply. Returns new reply id."""
    cursor = conn.execute(
        "INSERT INTO replies (submission_id, message, created_at) VALUES (?, ?, ?)",
        (submission_id, message, _now()),
    )
    mark_submission_replied(conn, submission_id)
    return cursor.lastrowid


def get_reply(
    conn: sqlite3.Connection,
    submission_id: int,
) -> sqlite3.Row | None:
    """Return the most recent reply for a submission, or None."""
    return conn.execute(
        """
        SELECT * FROM replies
        WHERE submission_id = ?
        ORDER BY created_at DESC
        LIMIT 1
        """,
        (submission_id,),
    ).fetchone()


# ---------------------------------------------------------------------------
# Encrypted file queries
# ---------------------------------------------------------------------------

def add_encrypted_file(
    conn: sqlite3.Connection,
    submission_id: int,
    filename_hint: str,
    ciphertext: bytes,
) -> int:
    """Attach an encrypted file blob to a submission. Returns new file id."""
    cursor = conn.execute(
        """
        INSERT INTO encrypted_files (submission_id, filename_hint, ciphertext, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (submission_id, filename_hint, ciphertext, _now()),
    )
    return cursor.lastrowid


def get_files_for_submission(
    conn: sqlite3.Connection,
    submission_id: int,
) -> list[sqlite3.Row]:
    """Return all encrypted file rows for a submission."""
    return conn.execute(
        "SELECT * FROM encrypted_files WHERE submission_id = ? ORDER BY id",
        (submission_id,),
    ).fetchall()
