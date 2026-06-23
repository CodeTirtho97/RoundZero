"""Question selection for a round.

This is the bridge between the generator (app/agents/question_generator.py) and
the round-start flow (Task 2). The design goal is unpredictability: each candidate
should get a freshly generated problem, so the bank is a *fallback/cache*, not the
primary source.

Resolution order in `get_question_for_round`:
  1. LIVE — generate a fresh, validated question now and persist it to the bank.
     This is what makes every attempt different.
  2. BANK — if live generation fails (LLM quota, Judge0 down, latency budget),
     fall back to a random stored question for the same (company, type, difficulty),
     excluding any already served in this session.
  3. BROADEN — if the bank has nothing left for that slot, fall back to a generic
     (company-agnostic) question of the same type/difficulty.

A question is scoped by (company_id, type, difficulty); `level` only flavours the
prompt, so bank rows are reusable across levels of the same company.
"""
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.question_generator import generator_for
from app.db.models import QuestionBank


async def pick_random_from_bank(
    session: AsyncSession,
    *,
    company_id: str | None,
    qtype: str,
    difficulty: str,
    exclude_ids: list[uuid.UUID] | None = None,
) -> QuestionBank | None:
    """Random validated question for the slot, excluding already-served ids."""
    stmt = (
        select(QuestionBank)
        .where(
            QuestionBank.company_id == company_id,
            QuestionBank.type == qtype,
            QuestionBank.difficulty == difficulty,
            QuestionBank.validated_at.is_not(None),
        )
        .order_by(func.random())
        .limit(1)
    )
    if exclude_ids:
        stmt = stmt.where(QuestionBank.id.notin_(exclude_ids))
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_question_for_round(
    session: AsyncSession,
    *,
    company_id: str,
    level: str,
    round_type: str,
    difficulty: str,
    focus_pool: list[str],
    exclude_ids: list[uuid.UUID] | None = None,
    prefer_live: bool = True,
) -> QuestionBank | None:
    """Resolve a question for a round, preferring fresh live generation.

    Persists a live-generated question into the bank (uncommitted — the caller's
    transaction commits) so it doubles as cache. Returns a QuestionBank instance,
    or None if every path is exhausted.
    """
    if prefer_live:
        # Dispatch by type: machine-coding spec, open prompt, or validated coding problem.
        generate = generator_for(round_type)
        try:
            result = await generate(
                company_id=company_id,
                level=level,
                round_type=round_type,
                difficulty=difficulty,
                focus=focus_pool,  # generator picks a random focus from the pool
            )
        except Exception:
            # quota exhausted / generation error — fall back to the seeded bank
            result = None
        if result is not None and result.question is not None:
            question = QuestionBank(**result.question)
            session.add(question)
            await session.flush()  # assign id without committing
            return question

    # Fallback: company-specific bank, then generic.
    question = await pick_random_from_bank(
        session,
        company_id=company_id,
        qtype=round_type,
        difficulty=difficulty,
        exclude_ids=exclude_ids,
    )
    if question is not None:
        return question

    return await pick_random_from_bank(
        session,
        company_id=None,
        qtype=round_type,
        difficulty=difficulty,
        exclude_ids=exclude_ids,
    )
