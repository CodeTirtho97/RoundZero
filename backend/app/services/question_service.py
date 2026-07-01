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
import asyncio
import logging
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.question_generator import generator_for
from app.config import settings
from app.db.models import QuestionBank, Round

logger = logging.getLogger(__name__)

# Coding round types validate their generated solution via the code runner. On a
# billable runner (RapidAPI key set) that costs ~8 submissions per round start, so
# live generation for these is gated by settings.ALLOW_BILLABLE_LIVE_GEN. Other
# (prompt-only) types are LLM-only and stay live for free.
_BILLABLE_CODING_TYPES = {"dsa", "oa"}

# Live-generation latency budgets. Coding pays for the 70B model + Judge0 validation (+ a few
# retries); the prompt-only types are a single LLM call. On timeout we fall back to the bank so
# a slow generation never stalls round start.
_GEN_BUDGET_SECONDS = {"dsa": 25.0, "oa": 25.0}
_GEN_BUDGET_DEFAULT = 12.0

# Live-generated questions are cached into the bank; keep the newest N per company slot so the
# bank doesn't grow without bound (see prune_live_cache — offline maintenance).
LIVE_CACHE_KEEP = 15


async def pick_random_from_bank(
    session: AsyncSession,
    *,
    company_id: str | None,
    qtype: str,
    difficulty: str | None,
    exclude_ids: list[uuid.UUID] | None = None,
) -> QuestionBank | None:
    """Random validated question for the slot, excluding already-served ids. `difficulty=None`
    matches ANY difficulty of the type (used to broaden the fallback so a round isn't dead just
    because the exact difficulty is unseeded)."""
    stmt = (
        select(QuestionBank)
        .where(
            QuestionBank.company_id == company_id,
            QuestionBank.type == qtype,
            QuestionBank.validated_at.is_not(None),
        )
        .order_by(func.random())
        .limit(1)
    )
    if difficulty is not None:
        stmt = stmt.where(QuestionBank.difficulty == difficulty)
    if exclude_ids:
        stmt = stmt.where(QuestionBank.id.notin_(exclude_ids))
    return (await session.execute(stmt)).scalar_one_or_none()


async def pick_mcqs_from_bank(
    session: AsyncSession,
    *,
    categories: list[str],
    count: int,
    exclude_ids: list[uuid.UUID] | None = None,
) -> list[QuestionBank]:
    """Pick `count` MCQs from the shared bank, balanced across `categories`.

    MCQs are SERVED from the seeded bank (you can't live-generate 10 at OA start). They live in
    the shared pool (company_id IS NULL); category lives in each row's `mcq.category`. We fetch a
    random over-sample and round-robin across the requested categories so the OA's MCQ set is a
    spread, not all one topic. Falls back to whatever's available if a category is thin/empty."""
    if count <= 0:
        return []
    stmt = (
        select(QuestionBank)
        .where(
            QuestionBank.type == "mcq",
            QuestionBank.company_id.is_(None),
            QuestionBank.validated_at.is_not(None),
        )
        .order_by(func.random())
        .limit(max(count * 5, 40))
    )
    if exclude_ids:
        stmt = stmt.where(QuestionBank.id.notin_(exclude_ids))
    rows = list((await session.execute(stmt)).scalars().all())
    if not rows:
        return []

    wanted = set(categories or [])
    if not wanted:
        return rows[:count]

    # Bucket by category, then round-robin across the requested categories for a balanced spread.
    buckets: dict[str, list[QuestionBank]] = {c: [] for c in wanted}
    leftover: list[QuestionBank] = []
    for r in rows:
        cat = (r.mcq or {}).get("category")
        if cat in buckets:
            buckets[cat].append(r)
        else:
            leftover.append(r)

    picked: list[QuestionBank] = []
    order = list(wanted)
    i = 0
    while len(picked) < count and any(buckets[c] for c in order):
        c = order[i % len(order)]
        if buckets[c]:
            picked.append(buckets[c].pop())
        i += 1
    # Top up from leftover (categories outside the request) if the requested ones ran dry.
    for r in leftover:
        if len(picked) >= count:
            break
        picked.append(r)
    return picked[:count]


def _live_gen_allowed(round_type: str) -> bool:
    """False when live-generating this round type would silently bill the code runner.

    A coding round (`dsa`/`oa`) validates its generated solution via the runner; on a
    billable runner (JUDGE0_API_KEY set, i.e. RapidAPI) that is ~8 submissions per
    round start. Guards against `ROUND_PREFER_LIVE=True` quietly racking up charges:
    such rounds fall back to the seeded bank unless `ALLOW_BILLABLE_LIVE_GEN=True`.
    """
    if (
        round_type in _BILLABLE_CODING_TYPES
        and settings.JUDGE0_API_KEY
        and not settings.ALLOW_BILLABLE_LIVE_GEN
    ):
        logger.warning(
            "live generation skipped for billable coding round '%s' — code runner is "
            "paid (RapidAPI); serving from bank. Set ALLOW_BILLABLE_LIVE_GEN=true to allow.",
            round_type,
        )
        return False
    return True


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
    if prefer_live and _live_gen_allowed(round_type):
        # Dispatch by type: machine-coding spec, open prompt, or validated coding problem.
        generate = generator_for(round_type)
        budget = _GEN_BUDGET_SECONDS.get(round_type, _GEN_BUDGET_DEFAULT)
        try:
            result = await asyncio.wait_for(
                generate(
                    company_id=company_id,
                    level=level,
                    round_type=round_type,
                    difficulty=difficulty,
                    focus=focus_pool,  # generator picks a random focus from the pool
                ),
                timeout=budget,
            )
        except asyncio.TimeoutError:
            logger.warning(
                "live question generation exceeded %.0fs for %s/%s/%s — falling back to bank",
                budget, company_id, round_type, difficulty,
            )
            result = None
        except Exception:
            # quota exhausted / generation error — log and fall back to the seeded bank
            logger.exception(
                "live question generation failed for %s/%s/%s — falling back to bank",
                company_id, round_type, difficulty,
            )
            result = None
        if result is not None and result.question is not None:
            question = QuestionBank(**result.question)
            session.add(question)
            await session.flush()  # assign id without committing
            return question

    # Fallback: company-specific bank, then the shared pool at the exact difficulty, then ANY
    # difficulty of this type in the shared pool. The bank is seeded gradually (a specific
    # (type, difficulty) slot may not be filled yet), so broadening difficulty keeps a round
    # playable instead of dead rather than relying on hardcoded questions.
    for cid, diff in (
        (company_id, difficulty),
        (None, difficulty),
        (None, None),
    ):
        question = await pick_random_from_bank(
            session, company_id=cid, qtype=round_type, difficulty=diff, exclude_ids=exclude_ids
        )
        if question is not None:
            return question
    return None


async def prune_live_cache(
    session: AsyncSession, *, keep_per_slot: int = LIVE_CACHE_KEEP, commit: bool = True
) -> int:
    """Trim the live-generated cache so the fallback bank stays lean.

    OFFLINE maintenance — NOT on the request path (it scans/deletes across every slot). For
    each company-specific (company_id IS NOT NULL) (type, difficulty) slot, keep the newest
    `keep_per_slot` validated questions and delete the older ones — but NEVER a question still
    referenced by a round. The Round→question_bank FK is `ondelete=SET NULL`, so deleting a
    referenced row would silently orphan that round's record; we exclude those. The shared
    seeded pool (company_id IS NULL) is never touched. Returns rows deleted.
    """
    rn = func.row_number().over(
        partition_by=(QuestionBank.company_id, QuestionBank.type, QuestionBank.difficulty),
        order_by=QuestionBank.validated_at.desc().nullslast(),
    ).label("rn")
    ranked = (
        select(QuestionBank.id.label("id"), rn)
        .where(QuestionBank.company_id.is_not(None))
        .subquery()
    )
    referenced = select(Round.question_id).where(Round.question_id.is_not(None))
    stale = select(ranked.c.id).where(ranked.c.rn > keep_per_slot, ranked.c.id.not_in(referenced))
    result = await session.execute(delete(QuestionBank).where(QuestionBank.id.in_(stale)))
    if commit:
        await session.commit()
    return result.rowcount or 0
