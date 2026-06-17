"""Round lifecycle: start / complete / skip, plus status + timer.

State machine per round: pending -> in_progress -> (completed | skipped).

Atomicity rules (enforced on start):
  - at most one round in_progress per session;
  - rounds must be entered in order — every earlier-order round must already be
    completed or skipped before a later one can start.

The server clock owns the timer (Redis); the conversation window lives in Redis
and is flushed to Postgres on complete/skip (and per-turn by the voice loop).
"""
import uuid
from datetime import datetime, timezone
from typing import Annotated

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import (
    check_round_limit,
    clear_messages,
    format_retry,
    get_redis,
    get_session_state,
    set_session_state,
)
from app.config import settings
from app.core.security import get_current_user
from app.data.loader import get_rounds
from app.db.models import InterviewSession, QuestionBank, Round, User
from app.db.session import get_session
from app.schemas.round import (
    CompleteRoundRequest,
    QuestionView,
    RoundStateOut,
    TimerState,
)
from app.services.conversation import persist_conversation
from app.services.question_service import get_question_for_round
from app.services.timer import clear_timer, get_timer, start_timer

router = APIRouter(prefix="/sessions/{session_id}/rounds", tags=["rounds"])

CODING_TYPES = {"dsa", "oa"}  # round types that need an assigned question_bank entry
TERMINAL = {"completed", "skipped"}


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── loaders / guards ──────────────────────────────────────────────────────────


async def _get_session(session_id: uuid.UUID, user: User, db: AsyncSession) -> InterviewSession:
    sess = await db.get(InterviewSession, session_id)
    if not sess or sess.user_id != user.id:
        raise HTTPException(status_code=404, detail="Session not found")
    return sess


async def _get_round(
    session_id: uuid.UUID, round_id: uuid.UUID, db: AsyncSession
) -> Round:
    rnd = await db.get(Round, round_id)
    if not rnd or rnd.session_id != session_id:
        raise HTTPException(status_code=404, detail="Round not found")
    return rnd


async def _session_rounds(session_id: uuid.UUID, db: AsyncSession) -> list[Round]:
    result = await db.execute(
        select(Round).where(Round.session_id == session_id).order_by(Round.round_order)
    )
    return list(result.scalars().all())


def _assert_startable(rounds: list[Round], target: Round) -> None:
    for r in rounds:
        if r.id != target.id and r.status == "in_progress":
            raise HTTPException(
                status_code=409,
                detail=f"Round '{r.label}' is already in progress — finish it first.",
            )
    for r in rounds:
        if r.round_order < target.round_order and r.status not in TERMINAL:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Earlier round '{r.label}' (#{r.round_order}) must be completed "
                    "or skipped before this one can start."
                ),
            )


# ── response building ───────────────────────────────────────────────────────


def _question_view(q: QuestionBank | None) -> QuestionView | None:
    if q is None:
        return None
    return QuestionView(
        id=q.id,
        type=q.type,
        difficulty=q.difficulty,
        title=q.title,
        description=q.description,
        constraints=q.constraints,
        examples=q.examples,
        starter_code=q.starter_code,
        tags=q.tags or [],
    )


def _build_state(rnd: Round, timer: dict | None, question: QuestionView | None) -> RoundStateOut:
    return RoundStateOut(
        id=rnd.id,
        session_id=rnd.session_id,
        round_order=rnd.round_order,
        type=rnd.type,
        label=rnd.label,
        duration_minutes=rnd.duration_minutes,
        difficulty=rnd.difficulty,
        status=rnd.status,
        score=rnd.score,
        max_score=rnd.max_score,
        started_at=rnd.started_at,
        completed_at=rnd.completed_at,
        timer=(
            TimerState(
                duration_seconds=timer["duration_seconds"],
                remaining_seconds=timer["remaining_seconds"],
                deadline=timer["deadline"],
                expired=timer["expired"],
            )
            if timer
            else None
        ),
        question=question,
    )


# ── Redis session-state mirror ────────────────────────────────────────────────


async def _sync_state(
    redis: aioredis.Redis,
    sess: InterviewSession,
    rounds: list[Round],
    served_ids: list[str] | None = None,
) -> None:
    """Mirror DB round/session status into the hot session-state blob."""
    state = await get_session_state(redis, str(sess.id))
    if not state:
        return
    status_by_id = {str(r.id): r.status for r in rounds}
    for entry in state.get("rounds", []):
        if entry["round_id"] in status_by_id:
            entry["status"] = status_by_id[entry["round_id"]]
    state["status"] = sess.status
    state["current_round_index"] = next(
        (i for i, e in enumerate(state.get("rounds", [])) if e["status"] not in TERMINAL),
        len(state.get("rounds", [])),
    )
    if served_ids is not None:
        state["served_question_ids"] = served_ids
    await set_session_state(redis, str(sess.id), state)


def _advance_session(sess: InterviewSession, rounds: list[Round]) -> None:
    """Bump session status as rounds progress."""
    if all(r.status in TERMINAL for r in rounds):
        sess.status = "completed"
        sess.completed_at = _now()
    elif sess.status == "pending":
        sess.status = "in_progress"


async def _finalize_round(
    db: AsyncSession,
    redis: aioredis.Redis,
    sess: InterviewSession,
    rnd: Round,
    *,
    new_status: str,                # "completed" | "skipped"
    score: float | None = None,
    code_submission: dict | None = None,
) -> None:
    """Shared terminal transition: flush transcript, set status/score, advance the
    session, then clear the hot Redis state. Used by complete/skip and OA finalize."""
    await persist_conversation(db, rnd, redis)
    if code_submission is not None:
        rnd.code_submission = code_submission
    if score is not None:
        rnd.score = score
    rnd.status = new_status
    rnd.completed_at = _now()

    rounds = await _session_rounds(sess.id, db)
    _advance_session(sess, rounds)
    await db.commit()
    await db.refresh(rnd)

    await clear_timer(redis, str(rnd.id))
    await clear_messages(redis, str(rnd.id))  # transcript now in Postgres
    rounds = await _session_rounds(sess.id, db)
    await _sync_state(redis, sess, rounds)


async def finalize_if_expired_oa(
    db: AsyncSession, redis: aioredis.Redis, sess: InterviewSession, rnd: Round
) -> bool:
    """Lazily auto-complete an OA round whose server-side timer has run out.

    With no background worker, expiry is enforced opportunistically: any status/
    timer read (or a late submit) triggers this. Score carries over from the last
    submission, or 0 if the candidate never submitted. Returns True if it acted.
    """
    if rnd.type != "oa" or rnd.status != "in_progress":
        return False
    timer = await get_timer(redis, str(rnd.id))
    # in-progress OA with no timer key => the key aged out past its deadline => expired
    expired = timer is None or timer["expired"]
    if not expired:
        return False
    await _finalize_round(db, redis, sess, rnd, new_status="completed", score=rnd.score or 0.0)
    return True


# ── endpoints ─────────────────────────────────────────────────────────────────


@router.post("/{round_id}/start", response_model=RoundStateOut)
async def start_round(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)

    # Idempotent: starting an already-running round just returns its live state.
    if rnd.status == "in_progress":
        timer = await get_timer(redis, str(round_id))
        question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
        return _build_state(rnd, timer, _question_view(question))

    if rnd.status in TERMINAL:
        raise HTTPException(status_code=409, detail=f"Round already {rnd.status}.")

    rounds = await _session_rounds(session_id, db)
    _assert_startable(rounds, rnd)

    # Rate limit: round starts per day (checked before the expensive question gen).
    limited, retry_after = await check_round_limit(redis, str(current_user.id))
    if limited:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Daily round limit reached ({settings.RATE_ROUNDS_PER_DAY}/day). "
                f"Try again in ~{format_retry(retry_after)}."
            ),
            headers={"Retry-After": str(retry_after)},
        )

    state = await get_session_state(redis, str(session_id)) or {}
    served_ids: list[str] = list(state.get("served_question_ids", []))

    # Assign a question for coding rounds (live-first, bank fallback).
    if rnd.type in CODING_TYPES and rnd.question_id is None:
        cfg_rounds = get_rounds(sess.company_id, sess.level)
        cfg = next((c for c in cfg_rounds if c["order"] == rnd.round_order), None)
        focus_pool = cfg.get("focus", []) if cfg else []
        question = await get_question_for_round(
            db,
            company_id=sess.company_id,
            level=sess.level,
            round_type=rnd.type,
            difficulty=rnd.difficulty,
            focus_pool=focus_pool,
            exclude_ids=[uuid.UUID(x) for x in served_ids],
            prefer_live=settings.ROUND_PREFER_LIVE,
        )
        if question is None:
            raise HTTPException(
                status_code=503,
                detail="No question available — generation failed and the bank is empty for this slot.",
            )
        rnd.question_id = question.id
        served_ids.append(str(question.id))

    rnd.status = "in_progress"
    rnd.started_at = _now()
    _advance_session(sess, rounds)
    await db.commit()
    await db.refresh(rnd)

    timer = await start_timer(redis, str(round_id), rnd.duration_minutes * 60)
    rounds = await _session_rounds(session_id, db)
    await _sync_state(redis, sess, rounds, served_ids=served_ids)

    question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
    return _build_state(rnd, timer, _question_view(question))


@router.post("/{round_id}/complete", response_model=RoundStateOut)
async def complete_round(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
    body: CompleteRoundRequest | None = None,
):
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)

    if rnd.status != "in_progress":
        raise HTTPException(
            status_code=409, detail=f"Cannot complete a round that is '{rnd.status}'."
        )

    await _finalize_round(
        db,
        redis,
        sess,
        rnd,
        new_status="completed",
        code_submission=body.code_submission if body else None,
    )
    return _build_state(rnd, None, None)


@router.post("/{round_id}/skip", response_model=RoundStateOut)
async def skip_round(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)

    if rnd.status in TERMINAL:
        raise HTTPException(status_code=409, detail=f"Round already {rnd.status}.")

    # _finalize_round flushes any partial transcript before marking skipped.
    await _finalize_round(db, redis, sess, rnd, new_status="skipped")
    return _build_state(rnd, None, None)


@router.get("/{round_id}", response_model=RoundStateOut)
async def get_round_state(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)
    await finalize_if_expired_oa(db, redis, sess, rnd)  # lazy server-side auto-complete
    timer = await get_timer(redis, str(round_id)) if rnd.status == "in_progress" else None
    question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
    return _build_state(rnd, timer, _question_view(question))


@router.get("/{round_id}/timer", response_model=TimerState | None)
async def get_round_timer(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    """Lightweight poll endpoint for the displayed countdown."""
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)
    await finalize_if_expired_oa(db, redis, sess, rnd)  # poll at 0:00 auto-completes OA
    timer = await get_timer(redis, str(round_id))
    if not timer:
        return None
    return TimerState(
        duration_seconds=timer["duration_seconds"],
        remaining_seconds=timer["remaining_seconds"],
        deadline=timer["deadline"],
        expired=timer["expired"],
    )
