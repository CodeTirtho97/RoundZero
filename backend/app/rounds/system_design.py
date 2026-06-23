"""System Design round — latest whiteboard description + vision-throttle (Redis).

The candidate's Excalidraw canvas is screenshotted every ~30s and described by Gemini
Vision. We keep only the LATEST description (the agent watches current state, not
history) and rate-limit how often we spend a Gemini call, so a chatty client can't burn
the vision quota. Running-summary state is shared via [[rounds/conversation_state]].
"""
import time

import redis.asyncio as aioredis

_TTL = 7_200               # 2h — matches session/conversation TTLs
ANALYZE_MIN_INTERVAL = 25  # seconds between Gemini whiteboard analyses


def _wb_key(round_id: str) -> str:
    return f"rz:round:{round_id}:whiteboard"


def _analyze_key(round_id: str) -> str:
    return f"rz:round:{round_id}:lastanalyze"


async def save_whiteboard_desc(redis: aioredis.Redis, round_id: str, description: str) -> None:
    """Store the latest Gemini description of the whiteboard (overwrites previous)."""
    await redis.set(_wb_key(round_id), description, ex=_TTL)


async def get_whiteboard_desc(redis: aioredis.Redis, round_id: str) -> str:
    return (await redis.get(_wb_key(round_id))) or ""


async def claim_analysis_slot(redis: aioredis.Redis, round_id: str) -> bool:
    """True if enough time has passed to spend another Gemini Vision analysis.

    Atomically records 'now' when it returns True, so concurrent screenshots can't both
    slip through the throttle.
    """
    now = time.time()
    last = await redis.get(_analyze_key(round_id))
    if last and now - float(last) < ANALYZE_MIN_INTERVAL:
        return False
    await redis.set(_analyze_key(round_id), str(now), ex=_TTL)
    return True
