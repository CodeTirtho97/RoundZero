"""DSA round — live code snapshot state in Redis.

The candidate's editor pushes a code snapshot every ~5s over the WebSocket. We
keep only the LATEST snapshot (the agent watches current state, not history) and
rate-limit how often the agent is allowed to proactively interject, so we don't
spam the candidate (or burn Groq tokens) on every keystroke-driven update.
"""
import json
import time

import redis.asyncio as aioredis

_CODE_TTL = 7_200             # 2h — matches session/conversation TTLs
OBSERVE_MIN_INTERVAL = 60     # seconds between proactive code observations (token-budgeted)
SUMMARY_EVERY = 8             # regenerate the running summary every N new messages


def _code_key(round_id: str) -> str:
    return f"rz:round:{round_id}:code"


def _obs_key(round_id: str) -> str:
    return f"rz:round:{round_id}:lastobs"


def _summary_key(round_id: str) -> str:
    return f"rz:round:{round_id}:summary"


def _summary_count_key(round_id: str) -> str:
    return f"rz:round:{round_id}:summary_count"


def _hints_key(round_id: str) -> str:
    return f"rz:round:{round_id}:hints_used"


async def incr_hints_used(redis: aioredis.Redis, round_id: str) -> int:
    """Count one on-demand hint the candidate took. Returns the new total. Flushed onto the
    round at completion and factored into scoring (a graded lifeline — hints lower the bar met)."""
    n = await redis.incr(_hints_key(round_id))
    await redis.expire(_hints_key(round_id), _CODE_TTL)
    return int(n)


async def get_hints_used(redis: aioredis.Redis, round_id: str) -> int:
    raw = await redis.get(_hints_key(round_id))
    return int(raw) if raw else 0


async def save_code(redis: aioredis.Redis, round_id: str, language: str, code: str) -> None:
    """Store the latest editor snapshot (overwrites the previous one)."""
    await redis.set(
        _code_key(round_id),
        json.dumps({"language": language, "code": code, "ts": time.time()}),
        ex=_CODE_TTL,
    )


async def get_code(redis: aioredis.Redis, round_id: str) -> dict | None:
    raw = await redis.get(_code_key(round_id))
    return json.loads(raw) if raw else None


async def claim_observation_slot(redis: aioredis.Redis, round_id: str) -> bool:
    """True if enough time has passed to run another proactive observation.

    Atomically records 'now' as the last observation time when it returns True,
    so concurrent updates can't both slip through the throttle.
    """
    now = time.time()
    last = await redis.get(_obs_key(round_id))
    if last and now - float(last) < OBSERVE_MIN_INTERVAL:
        return False
    await redis.set(_obs_key(round_id), str(now), ex=_CODE_TTL)
    return True


# ── running summary (older turns condensed; context = summary + last-N verbatim) ──


async def get_summary(redis: aioredis.Redis, round_id: str) -> str:
    return (await redis.get(_summary_key(round_id))) or ""


async def set_summary(redis: aioredis.Redis, round_id: str, text: str, message_count: int) -> None:
    await redis.set(_summary_key(round_id), text, ex=_CODE_TTL)
    await redis.set(_summary_count_key(round_id), str(message_count), ex=_CODE_TTL)


async def should_resummarize(
    redis: aioredis.Redis, round_id: str, total_messages: int, window: int
) -> bool:
    """True when enough new turns have fallen outside the verbatim window to
    justify regenerating the running summary (throttled by SUMMARY_EVERY)."""
    if total_messages <= window:
        return False
    last = await redis.get(_summary_count_key(round_id))
    last_count = int(last) if last else 0
    return total_messages - last_count >= SUMMARY_EVERY
