from contextlib import asynccontextmanager

import sentry_sdk
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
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
