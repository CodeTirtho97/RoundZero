"""Running-summary state for voice-only conversational rounds (Redis).

The round-agnostic subset of `rounds/dsa.py`: just the running summary that lets the
agent keep context past the last-N verbatim window without re-sending the whole
transcript on every turn (Groq token cap — see [[project-groq-quota]]). Behavioral,
technical-resume, hiring-manager and HR rounds all share these helpers.
"""
import redis.asyncio as aioredis

_TTL = 7_200       # 2h — matches session/conversation TTLs
SUMMARY_EVERY = 8  # regenerate the running summary every N new messages


def _summary_key(round_id: str) -> str:
    return f"rz:round:{round_id}:summary"


def _summary_count_key(round_id: str) -> str:
    return f"rz:round:{round_id}:summary_count"


async def get_summary(redis: aioredis.Redis, round_id: str) -> str:
    return (await redis.get(_summary_key(round_id))) or ""


async def set_summary(redis: aioredis.Redis, round_id: str, text: str, message_count: int) -> None:
    await redis.set(_summary_key(round_id), text, ex=_TTL)
    await redis.set(_summary_count_key(round_id), str(message_count), ex=_TTL)


async def should_resummarize(
    redis: aioredis.Redis, round_id: str, total_messages: int, window: int
) -> bool:
    """True when enough new turns have fallen outside the verbatim window to justify
    regenerating the running summary (throttled by SUMMARY_EVERY)."""
    if total_messages <= window:
        return False
    last = await redis.get(_summary_count_key(round_id))
    last_count = int(last) if last else 0
    return total_messages - last_count >= SUMMARY_EVERY
