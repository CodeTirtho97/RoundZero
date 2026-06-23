"""OA code execution endpoints — the Monaco "Run" and "Submit" buttons.

Scoped under a round so ownership + state are enforced consistently with the
round lifecycle (Task 2). No live AI here — that's the DSA round (Task 4).

  POST /sessions/{sid}/rounds/{rid}/run     -> execute (examples or custom stdin), no grading
  POST /sessions/{sid}/rounds/{rid}/submit  -> grade vs all test cases; OA auto-completes
"""
import uuid
from typing import Annotated

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import get_redis
from app.core.security import get_current_user
from app.db.models import QuestionBank, User
from app.db.session import get_session
from app.rounds import oa
from app.routers.rounds import (
    CODING_TYPES,
    _finalize_round,
    _get_round,
    _get_session,
    _now,
    submit_gate_remaining,
)
from app.schemas.round import RunRequest, RunResponse, SubmitRequest, SubmitResponse
from app.services import judge0

router = APIRouter(prefix="/sessions/{session_id}/rounds/{round_id}", tags=["code"])

MAX_CODE_CHARS = 64_000
MAX_STDIN_CHARS = 100_000


def _validate_payload(language: str, code: str, stdin: str | None = None) -> None:
    if language.strip().lower() not in judge0.LANGUAGE_IDS:
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported language '{language}'. Supported: {', '.join(sorted(judge0.LANGUAGE_IDS))}",
        )
    if not code.strip():
        raise HTTPException(status_code=422, detail="Code is empty.")
    if len(code) > MAX_CODE_CHARS:
        raise HTTPException(status_code=422, detail=f"Code exceeds {MAX_CODE_CHARS} chars.")
    if stdin is not None and len(stdin) > MAX_STDIN_CHARS:
        raise HTTPException(status_code=422, detail=f"stdin exceeds {MAX_STDIN_CHARS} chars.")


@router.post("/run", response_model=RunResponse)
async def run_code(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    body: RunRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)
    if rnd.status != "in_progress":
        raise HTTPException(status_code=409, detail="Round is not in progress.")
    if rnd.type not in CODING_TYPES:
        raise HTTPException(status_code=409, detail="This round is not a coding round.")
    _validate_payload(body.language, body.code, body.stdin)

    # NOTE: per-user run rate limiting is enforced here in Task 6.
    try:
        if body.stdin is not None:
            run = await oa.run_stdin(body.language, body.code, body.stdin)
            return RunResponse(mode="stdin", runs=[run])

        question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
        if not question:
            raise HTTPException(status_code=409, detail="Round has no assigned question.")
        runs = await oa.run_examples(question, body.language, body.code)
        return RunResponse(mode="examples", runs=runs)
    except judge0.Judge0Error as e:
        raise HTTPException(status_code=502, detail=f"Code runner unavailable: {e}")


@router.post("/submit", response_model=SubmitResponse)
async def submit_code(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    body: SubmitRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)
    if rnd.status != "in_progress":
        raise HTTPException(status_code=409, detail=f"Cannot submit to a '{rnd.status}' round.")
    if rnd.type not in CODING_TYPES:
        raise HTTPException(status_code=409, detail="This round is not a coding round.")
    if not rnd.question_id:
        raise HTTPException(status_code=409, detail="Round has no assigned question.")
    _validate_payload(body.language, body.code)

    question = await db.get(QuestionBank, rnd.question_id)
    if not question or not question.test_cases:
        raise HTTPException(status_code=409, detail="Assigned question has no test cases.")

    # exam-mode gate: OA submit finalizes the round, so block early submits
    if rnd.type == "oa":
        remaining = await submit_gate_remaining(redis, round_id)
        if remaining > 0:
            raise HTTPException(
                status_code=409,
                detail=f"You can submit in ~{remaining // 60}m {remaining % 60}s.",
            )

    try:
        report = await oa.grade_submission(question, body.language, body.code)
    except judge0.Judge0Error as e:
        raise HTTPException(status_code=502, detail=f"Code runner unavailable: {e}")

    score = oa.score_for(report, rnd.max_score)
    submission = {
        "language": body.language,
        "code": body.code,
        "submitted_at": _now().isoformat(),
        "results": report,
        "score": score,
    }

    # OA submission is final → auto-complete the round. DSA keeps the round open
    # (the live agent round ends via its own flow) but records the submission.
    if rnd.type == "oa":
        await _finalize_round(
            db, redis, sess, rnd, new_status="completed", score=score, code_submission=submission
        )
    else:
        rnd.code_submission = submission
        rnd.score = score
        await db.commit()
        await db.refresh(rnd)

    return SubmitResponse(
        status=rnd.status,
        score=score,
        max_score=rnd.max_score,
        total=report["total"],
        passed=report["passed"],
        verdict=report["verdict"],
        cases=report["cases"],
        compile_output=report["compile_output"],
    )
