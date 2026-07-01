import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import (
    check_loop_limit,
    delete_session_state,
    format_retry,
    get_redis,
    set_session_state,
)
from app.config import settings
from app.core.security import get_current_user
from app.data.loader import get_company, get_rounds
from app.data.round_spec import compose_what_to_expect, resolve_question_plan
from app.db.models import InterviewSession, Resume, Round, User
from app.db.session import get_session
from app.schemas.resume import ParsedResume
from app.schemas.session import (
    CriterionTrend,
    DashboardStats,
    RoundOut,
    RoundReadiness,
    SessionCreateRequest,
    SessionListItem,
    SessionOut,
)

import redis.asyncio as aioredis

router = APIRouter(prefix="/sessions", tags=["sessions"])


# ── helpers ───────────────────────────────────────────────────────────────────

def _build_session_out(
    session: InterviewSession,
    rounds: list[Round],
    company: dict,
) -> SessionOut:
    round_outs: list[RoundOut] = []
    for r in rounds:
        ro = RoundOut.model_validate(r)
        ro.what_to_expect = compose_what_to_expect(
            company,
            session.level,
            rtype=r.type,
            difficulty=r.difficulty,
            round_order=r.round_order,
            question_plan=r.question_plan,
        )
        round_outs.append(ro)
    return SessionOut(
        id=session.id,
        company_id=session.company_id,
        company_name=company["name"],
        company_logo=company["logo_url"],
        level=session.level,
        status=session.status,
        total_score=session.total_score,
        rounds=round_outs,
        created_at=session.created_at,
        completed_at=session.completed_at,
    )


async def _get_session_or_404(
    session_id: uuid.UUID,
    user: User,
    db: AsyncSession,
) -> InterviewSession:
    result = await db.execute(
        select(InterviewSession)
        .where(InterviewSession.id == session_id)
        .where(InterviewSession.user_id == user.id)
    )
    session = result.scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


# ── endpoints ─────────────────────────────────────────────────────────────────

@router.get("/{session_id}/resume", response_model=ParsedResume)
async def get_session_resume(
    session_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The parsed resume attached to this session — shown in the Technical + Resume round."""
    session = await _get_session_or_404(session_id, current_user, db)
    if not session.resume_id:
        raise HTTPException(status_code=404, detail="No resume attached to this session")
    resume = await db.get(Resume, session.resume_id)
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found")
    return ParsedResume.model_validate(resume.parsed_data)

@router.post("", status_code=status.HTTP_201_CREATED, response_model=SessionOut)
async def create_session(
    body: SessionCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    # Validate company + level exist in config
    company = get_company(body.company_id)
    if not company:
        raise HTTPException(status_code=422, detail=f"Unknown company: {body.company_id}")

    config_rounds = get_rounds(body.company_id, body.level)
    if not config_rounds:
        raise HTTPException(
            status_code=422,
            detail=f"Unknown level '{body.level}' for company '{body.company_id}'",
        )

    # Validate resume belongs to user (if provided)
    if body.resume_id:
        resume = await db.get(Resume, body.resume_id)
        if not resume or resume.user_id != current_user.id:
            raise HTTPException(status_code=404, detail="Resume not found")

    # Rate limit: full interview loops per week
    if settings.enforce_rate_limits:
        limited, retry_after = await check_loop_limit(redis, str(current_user.id))
        if limited:
            raise HTTPException(
                status_code=429,
                detail=(
                    f"Weekly interview limit reached ({settings.RATE_LOOPS_PER_WEEK} loops/week). "
                    f"Try again in ~{format_retry(retry_after)}."
                ),
                headers={"Retry-After": str(retry_after)},
            )

    # Create session row
    session = InterviewSession(
        user_id=current_user.id,
        resume_id=body.resume_id,
        company_id=body.company_id,
        level=body.level,
        status="pending",
    )
    db.add(session)
    await db.flush()  # populate session.id before creating rounds

    # Create round rows from company config. Each round carries its resolved question plan
    # (mode + count range) — round-type defaults with any company override applied.
    db_rounds: list[Round] = []
    for cfg in config_rounds:
        r = Round(
            session_id=session.id,
            round_order=cfg["order"],
            type=cfg["type"],
            label=cfg["label"],
            duration_minutes=cfg["duration_minutes"],
            difficulty=cfg["difficulty"],
            status="pending",
            max_score=10.0,
            question_plan=resolve_question_plan(cfg),
        )
        db.add(r)
        db_rounds.append(r)

    await db.flush()   # populate round IDs
    await db.commit()
    await db.refresh(session)
    for r in db_rounds:
        await db.refresh(r)

    # Seed Redis — agents read this to know what to run next
    await set_session_state(
        redis,
        str(session.id),
        {
            "session_id": str(session.id),
            "user_id": str(current_user.id),
            "company_id": body.company_id,
            "level": body.level,
            "status": "pending",
            "current_round_index": 0,
            "total_rounds": len(db_rounds),
            "resume_id": str(body.resume_id) if body.resume_id else None,
            "rounds": [
                {
                    "round_id": str(db_rounds[i].id),
                    "order": cfg["order"],
                    "type": cfg["type"],
                    "label": cfg["label"],
                    "difficulty": cfg["difficulty"],
                    "focus": cfg["focus"],
                    "duration_minutes": cfg["duration_minutes"],
                    "question_plan": db_rounds[i].question_plan,
                    "status": "pending",
                }
                for i, cfg in enumerate(config_rounds)
            ],
        },
    )

    return _build_session_out(session, db_rounds, company)


@router.get("", response_model=list[SessionListItem])
async def list_sessions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    result = await db.execute(
        select(InterviewSession)
        .where(InterviewSession.user_id == current_user.id)
        .order_by(InterviewSession.created_at.desc())
    )
    sessions = result.scalars().all()

    items: list[SessionListItem] = []
    for s in sessions:
        company = get_company(s.company_id) or {"name": s.company_id, "logo_url": ""}

        rounds_result = await db.execute(
            select(Round).where(Round.session_id == s.id)
        )
        rounds = rounds_result.scalars().all()
        completed = sum(1 for r in rounds if r.status == "completed")
        nxt = next(
            (r for r in sorted(rounds, key=lambda r: r.round_order)
             if r.status not in ("completed", "skipped")),
            None,
        )

        items.append(
            SessionListItem(
                id=s.id,
                company_id=s.company_id,
                company_name=company["name"],
                company_logo=company["logo_url"],
                level=s.level,
                status=s.status,
                total_score=s.total_score,
                total_rounds=len(rounds),
                completed_rounds=completed,
                next_round_type=nxt.type if nxt else None,
                next_round_label=nxt.label if nxt else None,
                created_at=s.created_at,
                completed_at=s.completed_at,
            )
        )
    return items


@router.get("/stats", response_model=DashboardStats)
async def session_stats(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Per-round-type readiness: the user's average score on each round type they've
    actually finished, normalised to 0-100 and sorted strongest-first. Powers the
    dashboard's "strongest vs. focus area" insight — declared before /{session_id}
    so the literal path isn't captured by the UUID route."""
    rows = await db.execute(
        select(Round.type, Round.score, Round.max_score)
        .join(InterviewSession, Round.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == current_user.id)
        .where(Round.status == "completed")
        .where(Round.score.is_not(None))
    )

    by_type: dict[str, list[float]] = {}
    for rtype, score, max_score in rows.all():
        if not max_score:
            continue
        by_type.setdefault(rtype, []).append(score / max_score * 100)

    readiness = [
        RoundReadiness(type=t, avg=round(sum(v) / len(v), 1), count=len(v))
        for t, v in by_type.items()
    ]
    readiness.sort(key=lambda r: r.avg, reverse=True)

    # Per-criterion trends — the fixed rubric names (Correctness, Communication, …) are shared
    # across round types, so a criterion's average is comparable across the whole loop history.
    crows = await db.execute(
        select(Round.feedback)
        .join(InterviewSession, Round.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == current_user.id)
        .where(Round.status == "completed")
        .where(Round.feedback.is_not(None))
        .order_by(Round.completed_at)  # chronological, so the recent-vs-earlier delta is meaningful
    )
    by_crit: dict[str, list[float]] = {}
    for (feedback,) in crows.all():
        for c in (feedback or {}).get("criteria", []):
            name, score = c.get("name"), c.get("score")
            if name and isinstance(score, (int, float)) and not isinstance(score, bool):
                by_crit.setdefault(str(name), []).append(float(score) * 10)  # 0-10 → 0-100

    criteria: list[CriterionTrend] = []
    for name, vals in by_crit.items():
        delta = 0.0
        if len(vals) >= 4:  # only show a trend once there's enough history to split
            half = len(vals) // 2
            earlier, recent = vals[:half], vals[half:]
            delta = round(sum(recent) / len(recent) - sum(earlier) / len(earlier), 1)
        criteria.append(
            CriterionTrend(name=name, avg=round(sum(vals) / len(vals), 1), count=len(vals), delta=delta)
        )
    criteria.sort(key=lambda c: c.avg, reverse=True)  # strongest first; tail = focus area

    return DashboardStats(readiness=readiness, criteria=criteria)


@router.get("/{session_id}", response_model=SessionOut)
async def get_session_detail(
    session_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    session = await _get_session_or_404(session_id, current_user, db)
    company = get_company(session.company_id) or {"name": session.company_id, "logo_url": ""}

    rounds_result = await db.execute(
        select(Round)
        .where(Round.session_id == session_id)
        .order_by(Round.round_order)
    )
    rounds = rounds_result.scalars().all()

    return _build_session_out(session, list(rounds), company)


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session(
    session_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    session = await _get_session_or_404(session_id, current_user, db)
    await db.delete(session)
    await db.commit()
    await delete_session_state(redis, str(session_id))
