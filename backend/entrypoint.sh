#!/bin/sh
set -e

echo "→ Syncing dependencies..."
pip install -e ".[dev]" --quiet

echo "→ Running migrations..."
alembic upgrade head

echo "→ Starting server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
