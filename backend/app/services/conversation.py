"""Persist a round's live conversation window from Redis into Postgres.

Architectural rule: conversation is synced to Postgres on every turn, not only at
round end — so a crash/disconnect mid-round never loses the transcript. The voice
WebSocket loop (Task 4/5) calls `persist_conversation` after each turn; the round
lifecycle endpoints call it again on complete/skip as a final flush.

This only mutates the Round object — the caller owns the transaction/commit.
"""
import redis.asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import get_messages
from app.db.models import Round


async def persist_conversation(
    db: AsyncSession, round_obj: Round, redis: aioredis.Redis
) -> int:
    """Copy the Redis conversation window into Round.conversation_history.

    Returns the number of messages persisted. Idempotent — the window is the
    source of truth, so re-running simply overwrites with the latest snapshot.
    Does nothing if the window is empty (avoids clobbering a prior transcript
    with [] after the window has already been cleared).
    """
    messages = await get_messages(redis, str(round_obj.id))
    if not messages:
        return 0
    round_obj.conversation_history = messages
    db.add(round_obj)
    return len(messages)
