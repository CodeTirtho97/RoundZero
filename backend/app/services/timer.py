"""Server-side round timer, held in Redis.

The clock is authoritative on the server — the client only *displays* remaining
time (architectural rule). We store the deadline once at round start; remaining
time is always derived from the server clock, so a client can't extend its own
timer and a page refresh recovers the true remaining time.

Key: rz:round:{round_id}:timer  -> JSON {started_at, duration_seconds, deadline}
TTL is set a little past the deadline so a just-expired timer is still readable
(the OA round needs to detect expiry to auto-submit).
"""
import json
import time

import redis.asyncio as aioredis

_GRACE_SECONDS = 120  # keep an expired timer readable this long after the deadline


def _timer_key(round_id: str) -> str:
    return f"rz:round:{round_id}:timer"


def _annotate(state: dict, now: float) -> dict:
    remaining = max(0.0, state["deadline"] - now)
    return {
        "duration_seconds": int(state["duration_seconds"]),
        "remaining_seconds": int(remaining),
        "deadline": state["deadline"],
        "expired": now >= state["deadline"],
    }


async def start_timer(
    redis: aioredis.Redis, round_id: str, duration_seconds: int
) -> dict:
    """Start (or restart) the round timer. Returns the annotated timer state."""
    now = time.time()
    state = {
        "started_at": now,
        "duration_seconds": int(duration_seconds),
        "deadline": now + duration_seconds,
    }
    await redis.set(
        _timer_key(round_id), json.dumps(state), ex=int(duration_seconds) + _GRACE_SECONDS
    )
    return _annotate(state, now)


async def get_timer(redis: aioredis.Redis, round_id: str) -> dict | None:
    """Current annotated timer state, or None if no timer is set / it has aged out."""
    raw = await redis.get(_timer_key(round_id))
    if not raw:
        return None
    return _annotate(json.loads(raw), time.time())


async def is_expired(redis: aioredis.Redis, round_id: str) -> bool:
    """True if the timer exists and the deadline has passed.

    Note: a timer whose key already aged out returns False here — callers that
    treat 'no timer on an in-progress round' as expired must check that case
    themselves (the timer key outlives the deadline by _GRACE_SECONDS).
    """
    timer = await get_timer(redis, round_id)
    return bool(timer and timer["expired"])


async def clear_timer(redis: aioredis.Redis, round_id: str) -> None:
    await redis.delete(_timer_key(round_id))
