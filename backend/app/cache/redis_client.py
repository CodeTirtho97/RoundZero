"""
Redis layer for RoundZero hot state.

Key schema (all prefixed rz:):
  rz:session:{session_id}       JSON blob — active session metadata
  rz:round:{round_id}:conv      List of JSON message strings (conversation window)
  rz:rl:{kind}:{user_id}        Sorted set — sliding-window rate limiter timestamps
"""
import json
import time
from typing import AsyncGenerator
from uuid import uuid4

import redis.asyncio as aioredis

from app.config import settings

# ── TTLs & limits ─────────────────────────────────────────────────────────────

SESSION_TTL = 7_200   # 2 hours — covers the longest interview loop
CONV_TTL    = 7_200
MAX_MESSAGES = 100    # cap per round; oldest messages pruned automatically

WEEK_SECONDS = 7 * 24 * 3600
DAY_SECONDS = 24 * 3600
HOUR_SECONDS = 3600


# ── Connection pool (module-level singleton) ──────────────────────────────────

_pool: aioredis.Redis | None = None


def _get_pool() -> aioredis.Redis:
    global _pool
    if _pool is None:
        _pool = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
    return _pool


async def get_redis() -> AsyncGenerator[aioredis.Redis, None]:
    """FastAPI dependency — yields the shared connection pool."""
    yield _get_pool()


# ── Key builders ──────────────────────────────────────────────────────────────

def _session_key(session_id: str) -> str:
    return f"rz:session:{session_id}"


def _conv_key(round_id: str) -> str:
    return f"rz:round:{round_id}:conv"


def _rl_key(kind: str, user_id: str) -> str:
    return f"rz:rl:{kind}:{user_id}"


# ── Session state ─────────────────────────────────────────────────────────────

async def set_session_state(redis: aioredis.Redis, session_id: str, data: dict) -> None:
    """Store or overwrite the active session state blob."""
    await redis.set(_session_key(session_id), json.dumps(data), ex=SESSION_TTL)


async def get_session_state(redis: aioredis.Redis, session_id: str) -> dict | None:
    raw = await redis.get(_session_key(session_id))
    return json.loads(raw) if raw else None


async def patch_session_state(redis: aioredis.Redis, session_id: str, patch: dict) -> dict:
    """Merge patch into existing session state and persist. Returns updated dict."""
    current = await get_session_state(redis, session_id) or {}
    current.update(patch)
    await set_session_state(redis, session_id, current)
    return current


async def refresh_session_ttl(redis: aioredis.Redis, session_id: str) -> None:
    """Reset expiry on an active session (call on each user message during a round)."""
    await redis.expire(_session_key(session_id), SESSION_TTL)


async def delete_session_state(redis: aioredis.Redis, session_id: str) -> None:
    await redis.delete(_session_key(session_id))


# ── Conversation window ───────────────────────────────────────────────────────

async def append_message(
    redis: aioredis.Redis, round_id: str, role: str, content: str
) -> None:
    """Append a message to the round's conversation list (capped at MAX_MESSAGES)."""
    key = _conv_key(round_id)
    await redis.rpush(key, json.dumps({"role": role, "content": content}))
    await redis.ltrim(key, -MAX_MESSAGES, -1)
    await redis.expire(key, CONV_TTL)


async def get_messages(redis: aioredis.Redis, round_id: str) -> list[dict]:
    """Return the full conversation window for a round."""
    raw = await redis.lrange(_conv_key(round_id), 0, -1)
    return [json.loads(m) for m in raw]


async def get_last_n_messages(
    redis: aioredis.Redis, round_id: str, n: int
) -> list[dict]:
    """Return the last n messages — used to build LLM context without full history."""
    raw = await redis.lrange(_conv_key(round_id), -n, -1)
    return [json.loads(m) for m in raw]


async def clear_messages(redis: aioredis.Redis, round_id: str) -> None:
    await redis.delete(_conv_key(round_id))


# ── Rate limiting (sliding window via sorted sets) ────────────────────────────

def format_retry(seconds: int) -> str:
    """Human-friendly 'time until reset' for rate-limit messages."""
    if seconds < 60:
        return f"{seconds}s"
    if seconds < HOUR_SECONDS:
        return f"{seconds // 60} min"
    if seconds < DAY_SECONDS:
        return f"{max(1, seconds // HOUR_SECONDS)} h"
    return f"{max(1, seconds // DAY_SECONDS)} d"


async def hit_rate_limit(
    redis: aioredis.Redis, key: str, limit: int, window: int
) -> tuple[bool, int]:
    """Record one hit in a rolling `window`-second window; report if over `limit`.

    Returns (limited, retry_after_seconds). A rejected hit is rolled back so it
    doesn't extend the window, and retry_after is the time until the oldest hit
    in the window ages out.
    """
    now = time.time()
    member = f"{now:.6f}:{uuid4().hex}"
    async with redis.pipeline(transaction=True) as pipe:
        pipe.zremrangebyscore(key, 0, now - window)
        pipe.zadd(key, {member: now})
        pipe.zcard(key)
        pipe.expire(key, window)
        results = await pipe.execute()
    count = results[2]
    if count > limit:
        await redis.zrem(key, member)
        oldest = await redis.zrange(key, 0, 0, withscores=True)
        retry_after = int(window - (now - oldest[0][1])) + 1 if oldest else window
        return True, max(1, retry_after)
    return False, 0


async def peek_rate_count(redis: aioredis.Redis, key: str, window: int) -> int:
    """Current count in the rolling window WITHOUT consuming a hit (for usage display)."""
    now = time.time()
    await redis.zremrangebyscore(key, 0, now - window)
    return int(await redis.zcard(key))


async def loop_usage(redis: aioredis.Redis, user_id: str) -> int:
    return await peek_rate_count(redis, _rl_key("loops", user_id), WEEK_SECONDS)


async def round_usage(redis: aioredis.Redis, user_id: str) -> int:
    return await peek_rate_count(redis, _rl_key("rounds", user_id), DAY_SECONDS)


async def check_loop_limit(redis: aioredis.Redis, user_id: str) -> tuple[bool, int]:
    return await hit_rate_limit(
        redis, _rl_key("loops", user_id), settings.RATE_LOOPS_PER_WEEK, WEEK_SECONDS
    )


async def check_round_limit(redis: aioredis.Redis, user_id: str) -> tuple[bool, int]:
    return await hit_rate_limit(
        redis, _rl_key("rounds", user_id), settings.RATE_ROUNDS_PER_DAY, DAY_SECONDS
    )


async def check_voice_limit(redis: aioredis.Redis, user_id: str) -> tuple[bool, int]:
    return await hit_rate_limit(
        redis, _rl_key("voice", user_id), settings.RATE_VOICE_TURNS_PER_HOUR, HOUR_SECONDS
    )


# ── Health check ──────────────────────────────────────────────────────────────

async def ping() -> bool:
    try:
        return await _get_pool().ping()
    except Exception:
        return False
