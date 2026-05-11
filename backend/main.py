"""
backend/main.py — FastAPI application factory and entry point.

Wires together: lifecycle, middleware stack, route registration, and the
public-key endpoint. No business logic lives here.

Run with:
    uvicorn backend.main:app --host 0.0.0.0 --port 8000
"""

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.database import init_db
from backend.middleware.no_log import SuppressAccessLogMiddleware
from backend.middleware.rate_limit import RateLimitMiddleware
from backend.routes import admin, retrieve, submit

# ---------------------------------------------------------------------------
# Public key loading
# ---------------------------------------------------------------------------

_PROJECT_ROOT = Path(__file__).parent.parent


def _load_public_key() -> str:
    """
    Load the journalist's public key at startup.

    Priority:
      1. WHISTLESAFE_PUBLIC_KEY environment variable (Docker / production)
      2. public_key.txt in the project root (local dev)

    Raises RuntimeError if neither is found — the app cannot start without it.
    """
    key = os.environ.get("WHISTLESAFE_PUBLIC_KEY", "").strip()
    if key:
        return key

    pub_path = _PROJECT_ROOT / "public_key.txt"
    if pub_path.exists():
        key = pub_path.read_text().strip()
        if key:
            return key

    raise RuntimeError(
        "Public key not found. Set WHISTLESAFE_PUBLIC_KEY env var "
        "or place public_key.txt in the project root. "
        "Generate keys with: python generate_keys.py"
    )


# ---------------------------------------------------------------------------
# Lifespan — startup / shutdown
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    # --- startup ---
    init_db()
    app.state.public_key = _load_public_key()
    yield
    # --- shutdown (nothing to tear down) ---


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(
    title="WhistleSafe",
    docs_url=None,      # disable Swagger UI in all environments
    redoc_url=None,     # disable ReDoc
    openapi_url=None,   # disable OpenAPI schema endpoint
    lifespan=lifespan,
)

# ---------------------------------------------------------------------------
# Middleware — order matters: outermost layer executes first on request,
# last on response. Stack from bottom (innermost) to top (outermost):
#   CORS → RateLimit → SuppressAccessLog
# ---------------------------------------------------------------------------

_CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "WHISTLESAFE_CORS_ORIGINS", "http://localhost:8000"
    ).split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    allow_credentials=False,
)

app.add_middleware(RateLimitMiddleware)
app.add_middleware(SuppressAccessLogMiddleware)


# ---------------------------------------------------------------------------
# Security headers — applied to every response
# ---------------------------------------------------------------------------

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "frame-ancestors 'none';"
    )
    return response


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

app.include_router(submit.router, prefix="/api")
app.include_router(retrieve.router, prefix="/api")
app.include_router(admin.router, prefix="/api/admin")


@app.get("/api/public-key")
async def get_public_key(request: Request):
    """
    Return the journalist's public key.

    The browser fetches this on page load and uses it with tweetnacl.js
    to encrypt the submission before sending anything to the server.
    This endpoint reveals nothing sensitive — the public key is, by
    definition, public.
    """
    return JSONResponse({"public_key": request.app.state.public_key})


# ---------------------------------------------------------------------------
# Static frontend — served last so API routes take priority
# ---------------------------------------------------------------------------

_FRONTEND = _PROJECT_ROOT / "frontend"
if _FRONTEND.exists():
    app.mount("/", StaticFiles(directory=str(_FRONTEND), html=True), name="frontend")
