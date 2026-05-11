# WhistleSafe — self-hostable encrypted whistleblower platform
# Build: docker build -t whistlesafe .
# Run:   docker compose up

FROM python:3.11-slim

# Non-root user — never run as root inside the container
RUN useradd --create-home --shell /bin/bash whistlesafe

WORKDIR /app

# Install dependencies first (layer-cached separately from source code)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source
COPY backend/   ./backend/
COPY frontend/  ./frontend/
COPY journalist-cli/ ./journalist-cli/

# Create data directory for SQLite (mounted as a volume in production)
RUN mkdir -p /app/data && chown whistlesafe:whistlesafe /app/data

# Switch to non-root user
USER whistlesafe

EXPOSE 8000

# --no-access-log is a belt-and-suspenders backup to SuppressAccessLogMiddleware.
# --workers 1 keeps the in-memory rate limiter consistent (no cross-process state).
CMD ["uvicorn", "backend.main:app", \
     "--host", "0.0.0.0", \
     "--port", "8000", \
     "--no-access-log", \
     "--workers", "1"]
