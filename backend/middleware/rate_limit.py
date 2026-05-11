"""
backend/middleware/rate_limit.py — In-memory sliding-window rate limiter.

Limits are per IP address, per endpoint prefix:
    /api/submit  — 5 requests / 60 s  (strict: prevents submission spam)
    /api/status  — 20 requests / 60 s (moderate: slows passphrase brute-force)
    everything   — 60 requests / 60 s (lenient default)

Uses a deque per (ip, bucket) pair. Each entry is a timestamp; entries
older than the window are dropped on every check — O(1) amortised.

In-memory only: limits reset on server restart and are not shared across
multiple processes. For multi-process deployments, replace with Redis.
"""

import time
import threading
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

# (path_prefix, max_requests, window_seconds)
_RULES: list[tuple[str, int, int]] = [
    ("/api/submit", 5,  60),
    ("/api/status", 20, 60),
    ("/api/",       60, 60),
]

_DEFAULT_LIMIT  = 60
_DEFAULT_WINDOW = 60

# {(ip, bucket): deque of timestamps}
_counters: dict[tuple[str, str], deque] = defaultdict(deque)
_lock = threading.Lock()


def _get_ip(request: Request) -> str:
    """Extract the client IP, respecting X-Forwarded-For if set by a trusted proxy."""
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _bucket_and_limit(path: str) -> tuple[str, int, int]:
    """Return (bucket_key, max_requests, window_seconds) for a request path."""
    for prefix, limit, window in _RULES:
        if path.startswith(prefix):
            return prefix, limit, window
    return "default", _DEFAULT_LIMIT, _DEFAULT_WINDOW


def _is_allowed(ip: str, bucket: str, limit: int, window: int) -> bool:
    """Return True if the request is within the rate limit, False if exceeded."""
    now = time.monotonic()
    key = (ip, bucket)

    with _lock:
        q = _counters[key]
        # Drop timestamps outside the sliding window.
        cutoff = now - window
        while q and q[0] < cutoff:
            q.popleft()

        if len(q) >= limit:
            return False

        q.append(now)
        return True


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        ip = _get_ip(request)
        bucket, limit, window = _bucket_and_limit(request.url.path)

        if not _is_allowed(ip, bucket, limit, window):
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please wait and try again."},
                headers={"Retry-After": str(window)},
            )

        return await call_next(request)
