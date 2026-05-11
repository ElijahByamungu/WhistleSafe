"""
backend/middleware/no_log.py — Suppress uvicorn's per-request access log.

Uvicorn normally prints one line per request:
    INFO: POST /api/submit HTTP/1.1 201

On a whistleblower platform this is a liability: server logs reveal
submission timing and which endpoints a source hit. We silence the
uvicorn.access logger so no request metadata is written anywhere.

Application errors (uvicorn.error) are left untouched — crashes still
surface in logs.
"""

import logging

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request


class SuppressAccessLogMiddleware(BaseHTTPMiddleware):
    def __init__(self, app):
        super().__init__(app)
        # Raise the threshold so INFO-level access records are never emitted.
        logging.getLogger("uvicorn.access").setLevel(logging.WARNING)

    async def dispatch(self, request: Request, call_next):
        return await call_next(request)
