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
from app.schemas.round import (
    OaFinishRequest,
    OaFinishResponse,
    RunRequest,
    RunResponse,
    SubmitRequest,
    SubmitResponse,
)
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

        # Multi-question OA: run the requested coding item (validated as part of this round);
        # otherwise the round's primary question (DSA, or a legacy single-question OA).
        qid = rnd.question_id
        if body.question_id is not None:
            in_round = rnd.oa_items and any(
                it.get("kind") == "coding" and it.get("question_id") == str(body.question_id)
                for it in rnd.oa_items
            )
            if not in_round and body.question_id != rnd.question_id:
                raise HTTPException(status_code=404, detail="That question is not part of this round.")
            qid = body.question_id
        question = await db.get(QuestionBank, qid) if qid else None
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


# Coding items weigh more than MCQs in the OA total (coding is the harder signal).
_CODING_WEIGHT = 3.0
_MCQ_WEIGHT = 1.0


def _oa_verdict(overall: int) -> str:
    if overall >= 80:
        return "strong_hire"
    if overall >= 65:
        return "hire"
    if overall >= 50:
        return "lean_hire"
    return "no_hire"


@router.post("/oa/finish", response_model=OaFinishResponse)
async def finish_oa(
    session_id: uuid.UUID,
    round_id: uuid.UUID,
    body: OaFinishRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    """Grade and finalize a multi-question OA in one shot: every coding item against its hidden
    tests + every MCQ against its answer, aggregated (coding weighted heavier) into the round
    score. Unanswered items count as 0. Writes deterministic feedback (OA is objective, so the
    LLM scorer is skipped) and auto-completes the round."""
    sess = await _get_session(session_id, current_user, db)
    rnd = await _get_round(session_id, round_id, db)
    if rnd.type != "oa":
        raise HTTPException(status_code=409, detail="Not an OA round.")
    if rnd.status != "in_progress":
        raise HTTPException(status_code=409, detail=f"Cannot finish a '{rnd.status}' round.")

    remaining = await submit_gate_remaining(redis, round_id)
    if remaining > 0:
        raise HTTPException(
            status_code=409, detail=f"You can finish in ~{remaining // 60}m {remaining % 60}s."
        )

    items = rnd.oa_items or []
    coding_items = [it for it in items if it.get("kind") == "coding"]
    mcq_items = [it for it in items if it.get("kind") == "mcq"]
    coding_ans = {str(a.question_id): a for a in body.coding}
    mcq_ans = {str(a.question_id): a for a in body.mcq}

    # ── grade coding items ──
    coding_details: list[dict] = []
    coding_frac: dict[str, float] = {}
    coding_passed = coding_total = 0
    for it in coding_items:
        qid = it["question_id"]
        ans = coding_ans.get(qid)
        q = await db.get(QuestionBank, uuid.UUID(qid))
        title = q.title if q else "Coding"
        report = None
        if ans and ans.code.strip() and q and q.test_cases:
            _validate_payload(ans.language, ans.code)
            try:
                report = await oa.grade_submission(q, ans.language, ans.code)
            except judge0.Judge0Error as e:
                raise HTTPException(status_code=502, detail=f"Code runner unavailable: {e}")
            coding_passed += report["passed"]
            coding_total += report["total"]
            coding_frac[qid] = report["passed"] / report["total"] if report["total"] else 0.0
        else:
            coding_frac[qid] = 0.0
        coding_details.append({
            "question_id": qid,
            "title": title,
            "difficulty": q.difficulty if q else None,
            "language": ans.language if ans else None,
            "code": ans.code if ans else "",
            "results": report,
        })

    # ── grade MCQ items ──
    mcq_details: list[dict] = []
    mcq_correct = 0
    for it in mcq_items:
        qid = it["question_id"]
        ans = mcq_ans.get(qid)
        q = await db.get(QuestionBank, uuid.UUID(qid))
        mcq = q.mcq or {}
        correct = bool(ans and mcq and ans.selected_index == mcq.get("correct_index"))
        if correct:
            mcq_correct += 1
        # Store the full item so the scorecard can show stem/options/correct answer/explanation
        # without re-fetching (it's a post-round learning report — revealing the key is the point).
        mcq_details.append({
            "question_id": qid,
            "question": q.description if q else "",
            "options": list(mcq.get("options") or []),
            "correct_index": mcq.get("correct_index"),
            "explanation": mcq.get("explanation"),
            "selected_index": ans.selected_index if ans else None,
            "correct": correct,
            "category": mcq.get("category"),
        })

    # ── aggregate (coding weighted heavier) ──
    num = den = 0.0
    for it in coding_items:
        num += _CODING_WEIGHT * coding_frac[it["question_id"]]
        den += _CODING_WEIGHT
    for d in mcq_details:
        num += _MCQ_WEIGHT * (1.0 if d["correct"] else 0.0)
        den += _MCQ_WEIGHT
    overall_frac = num / den if den else 0.0
    score = round(overall_frac * rnd.max_score, 2)
    overall = round(overall_frac * 100)

    # ── deterministic feedback (OA is objectively graded — no LLM scorer) ──
    criteria: list[dict] = []
    coding_avg = sum(coding_frac.values()) / len(coding_items) if coding_items else 0.0
    mcq_avg = mcq_correct / len(mcq_items) if mcq_items else 0.0
    if coding_items:
        criteria.append({
            "name": "Coding",
            "score": round(coding_avg * 10),
            "comment": f"{coding_passed}/{coding_total} hidden tests passed across {len(coding_items)} problem(s).",
        })
    if mcq_items:
        criteria.append({
            "name": "MCQs",
            "score": round(mcq_avg * 10),
            "comment": f"{mcq_correct}/{len(mcq_items)} correct.",
        })
    strengths: list[str] = []
    improvements: list[str] = []
    if coding_items and coding_avg >= 0.8:
        strengths.append("Strong coding accuracy against the hidden tests.")
    if mcq_items and mcq_avg >= 0.8:
        strengths.append("Solid grasp of CS fundamentals in the MCQ section.")
    if coding_items and coding_avg < 0.5:
        improvements.append("Several hidden coding tests failed — revisit edge cases and correctness.")
    if mcq_items and mcq_avg < 0.5:
        improvements.append("Brush up the MCQ topics (CS fundamentals / aptitude).")
    summary = f"Auto-graded OA: {coding_passed}/{coding_total} coding tests passed" + (
        f", {mcq_correct}/{len(mcq_items)} MCQs correct." if mcq_items else "."
    )
    rnd.feedback = {
        "overall": overall,
        "verdict": _oa_verdict(overall),
        "summary": summary,
        "criteria": criteria,
        "strengths": strengths,
        "improvements": improvements,
        "ideal_answer": "",
    }

    # Artifact for the scorecard receipts: full per-item detail, plus a representative coding
    # submission in the {language, code, results} shape the scorecard's _code_for already reads.
    code_submission: dict = {"oa": {"coding": coding_details, "mcq": mcq_details,
                                    "score": score, "max_score": rnd.max_score}}
    primary = max(
        (d for d in coding_details if d.get("results")),
        key=lambda d: d["results"]["passed"] / d["results"]["total"] if d["results"]["total"] else 0.0,
        default=None,
    )
    if primary:
        code_submission.update(language=primary["language"], code=primary["code"], results=primary["results"])

    await _finalize_round(
        db, redis, sess, rnd, new_status="completed", score=score, code_submission=code_submission
    )
    return OaFinishResponse(
        status=rnd.status,
        score=score,
        max_score=rnd.max_score,
        overall=overall,
        verdict=rnd.feedback["verdict"],
        coding_passed=coding_passed,
        coding_total=coding_total,
        mcq_correct=mcq_correct,
        mcq_total=len(mcq_items),
    )
