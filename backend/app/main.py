import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import sentry_sdk
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings

logger = logging.getLogger(__name__)


def _upgrade_db() -> None:
    """Run `alembic upgrade head` synchronously. Called in a worker thread (env.py uses
    asyncio.run, which can't run inside the server's event loop)."""
    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]  # backend/ (holds alembic.ini + alembic/)
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))  # absolute, cwd-independent
    command.upgrade(cfg, "head")


async def _run_migrations() -> None:
    """Bring the DB schema to head on startup so a new column never strands the app. Best-effort:
    log and continue on failure (a bad migration shouldn't take the whole service down)."""
    try:
        await asyncio.to_thread(_upgrade_db)
        logger.info("DB migrations applied (alembic upgrade head).")
    except Exception:
        logger.exception("startup migration failed — continuing; run 'alembic upgrade head' manually.")
from app.routers.auth import router as auth_router
from app.routers.code import router as code_router
from app.routers.companies import router as companies_router
from app.routers.interviews import router as interviews_router
from app.routers.rounds import router as rounds_router
from app.routers.scores import router as scores_router
from app.routers.setup import router as setup_router
from app.routers.voice import router as voice_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.SENTRY_DSN:
        sentry_sdk.init(dsn=settings.SENTRY_DSN, traces_sample_rate=0.1)
    if settings.RUN_MIGRATIONS_ON_STARTUP:
        await _run_migrations()
    yield


app = FastAPI(title="RoundZero API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(setup_router)
app.include_router(companies_router)
app.include_router(interviews_router)
app.include_router(rounds_router)
app.include_router(code_router)
app.include_router(voice_router)
app.include_router(scores_router)


@app.get("/health")
async def health():
    from app.cache.redis_client import ping
    redis_ok = await ping()
    return {"status": "ok", "redis": "ok" if redis_ok else "unreachable"}
