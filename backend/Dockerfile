# ── base: shared deps layer ──────────────────────────────────────────────────
FROM python:3.12-slim AS base

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# Install runtime deps against an empty package shell so the layer caches on
# pyproject.toml alone (source changes don't bust it).
COPY pyproject.toml .
RUN mkdir -p app && touch app/__init__.py
RUN pip install --no-cache-dir -e "."

# ── dev: source is volume-mounted by docker-compose; entrypoint re-syncs deps ──
FROM base AS dev

RUN pip install --no-cache-dir -e ".[dev]"
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
CMD ["/entrypoint.sh"]

# ── prod: source baked in, migrations run on boot, uvicorn without --reload ────
# This is the FINAL stage, so `docker build` (and Render) produce the prod image
# by default. docker-compose targets `dev` explicitly, so local dev is unaffected.
FROM base AS prod

COPY . .
RUN pip install --no-cache-dir -e "." \
    && chmod +x /app/entrypoint.prod.sh
CMD ["/app/entrypoint.prod.sh"]
