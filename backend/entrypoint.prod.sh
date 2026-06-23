#!/bin/sh
# Production entrypoint: apply DB migrations, then serve. No --reload, no dep re-sync
# (deps + source are baked into the image). Render injects $PORT; default to 8000 locally.
set -e

echo "→ Running migrations..."
alembic upgrade head

echo "→ Starting server on port ${PORT:-8000}..."
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
