"""Scorecard — aggregate per-round scores into a session verdict.

Rounds are scored LAZILY on first view (the result is cached in `round.feedback`) by the
structured scoring agent. Only rounds with real captured work (a code submission and/or a
conversation transcript) are scored; the rest carry a note until their agent ships.
"""
import asyncio
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents import machine_coding_agent, scoring_agent
from app.core.security import get_current_user
from app.data.loader import get_company
from app.db.models import QuestionBank, Round, User
from app.db.session import get_session
from app.routers.rounds import _get_session, _session_rounds
from app.schemas.score import (
    CodeReceipt,
    OaBreakdown,
    OaCodingItem,
    OaMcqItem,
    RoundScoreOut,
    ScorecardOut,
    TranscriptTurn,
)

router = APIRouter(prefix="/sessions/{session_id}", tags=["scores"])

# Round types we currently have enough signal to score (real artifact + agent).
SCOREABLE = {
    "oa", "dsa", "machine_coding", "system_design",
    "behavioral", "technical_resume", "hiring_manager", "hr",
}

# Relative importance of each round when rolling up the session total. Technical signal
# (live coding, machine coding, design) weighs most; HR/fit rounds least. See `_weighted_total`.
ROUND_WEIGHTS = {
    "oa": 1.0,
    "dsa": 2.0,
    "machine_coding": 2.0,
    "system_design": 1.8,
    "technical_resume": 1.5,
    "behavioral": 1.0,
    "hiring_manager": 1.2,
    "hr": 0.5,
}

# Stored transcripts use OpenAI-style roles; label them unambiguously for the scorer so it
# never mistakes the interviewer's greeting/questions for the candidate's own contributions.
ROLE_LABEL = {"user": "Candidate", "assistant": "Interviewer"}


def _candidate_turns(rnd: Round) -> list[str]:
    """The candidate's own spoken turns (role == user) with non-empty content."""
    return [
        (m.get("content") or "").strip()
        for m in (rnd.conversation_history or [])
        if m.get("role") == "user" and (m.get("content") or "").strip()
    ]


def _has_candidate_signal(rnd: Round) -> bool:
    """True if the candidate actually produced something to score — code, a whiteboard, or at
    least one spoken turn. The interviewer's greeting alone is NOT candidate signal."""
    cs = rnd.code_submission or {}
    if (cs.get("code") or "").strip():
        return True
    if (cs.get("whiteboard_description") or "").strip():
        return True
    return bool(_candidate_turns(rnd))


def _artifact_for(rnd: Round) -> str:
    """Assemble the evidence the scorer sees for a round (code + test results + transcript)."""
    parts: list[str] = []
    cs = rnd.code_submission or {}
    if cs.get("code"):
        parts.append(f"Candidate's code ({cs.get('language', 'unknown')}):\n{cs['code']}")
        res = cs.get("results")
        if isinstance(res, dict):
            parts.append(
                f"Automated test results: {res.get('passed')}/{res.get('total')} passed "
                f"(verdict: {res.get('verdict')})."
            )
    if cs.get("whiteboard_description"):
        parts.append(f"Final whiteboard (auto-described from the canvas):\n{cs['whiteboard_description']}")
    hist = rnd.conversation_history or []
    if hist:
        convo = "\n".join(
            f"{ROLE_LABEL.get(m.get('role'), m.get('role'))}: {m.get('content')}"
            for m in hist
            if m.get("content")
        )
        if convo:
            parts.append(
                "Interview conversation — score ONLY the lines spoken by 'Candidate'. The "
                "'Interviewer' lines are context (the questions asked); never credit the candidate "
                "for the interviewer's words:\n" + convo
            )
    if (rnd.hints_used or 0) > 0:
        parts.append(
            f"NOTE: the candidate took {rnd.hints_used} on-demand hint(s) during this round — "
            "weigh this against them (needing hints to progress lowers the bar met)."
        )
    return "\n\n".join(parts).strip()


def _transcript_for(rnd: Round) -> list[TranscriptTurn]:
    """The round's conversation as labelled turns — the receipts shown on the scorecard."""
    speaker = {"user": "candidate", "assistant": "interviewer"}
    turns: list[TranscriptTurn] = []
    for m in rnd.conversation_history or []:
        content = (m.get("content") or "").strip()
        if not content:
            continue
        turns.append(TranscriptTurn(speaker=speaker.get(m.get("role"), m.get("role") or "interviewer"), content=content))
    return turns


def _code_for(rnd: Round) -> CodeReceipt | None:
    """The round's code submission (+ auto-test result) as a receipt, if any was captured."""
    cs = rnd.code_submission or {}
    code = (cs.get("code") or "").strip()
    if not code:
        return None
    res = cs.get("results") if isinstance(cs.get("results"), dict) else {}
    return CodeReceipt(
        language=cs.get("language") or "unknown",
        code=code,
        passed=res.get("passed"),
        total=res.get("total"),
        verdict=res.get("verdict"),
    )


def _oa_breakdown(rnd: Round) -> OaBreakdown | None:
    """Per-item OA results (coding problems + MCQs) from the stored finish artifact, for the
    scorecard's item-by-item view. None for non-OA rounds (or a legacy single-question OA)."""
    oa = (rnd.code_submission or {}).get("oa")
    if not isinstance(oa, dict):
        return None
    coding = [
        OaCodingItem(
            title=c.get("title") or "Coding",
            difficulty=c.get("difficulty"),
            language=c.get("language"),
            code=c.get("code") or "",
            passed=(c.get("results") or {}).get("passed"),
            total=(c.get("results") or {}).get("total"),
            verdict=(c.get("results") or {}).get("verdict"),
        )
        for c in (oa.get("coding") or [])
    ]
    mcq = [
        OaMcqItem(
            question=m.get("question") or "",
            options=list(m.get("options") or []),
            selected_index=m.get("selected_index"),
            correct_index=m.get("correct_index"),
            correct=bool(m.get("correct")),
            explanation=m.get("explanation"),
            category=m.get("category"),
        )
        for m in (oa.get("mcq") or [])
    ]
    return OaBreakdown(coding=coding, mcq=mcq)


def _no_signal_feedback(rnd: Round) -> dict:
    """Deterministic 0 for a completed round where the candidate produced nothing — so a silent
    conversational round (only the interviewer's greeting on record) can never be hallucinated
    into a passing score."""
    convo = rnd.type in {"behavioral", "technical_resume", "hiring_manager", "hr", "dsa", "system_design"}
    detail = "didn't respond to the interviewer" if convo else "didn't submit any work"
    return {
        "overall": 0,
        "verdict": "no_hire",
        "summary": f"No work was captured for this round — the candidate {detail}, so there is nothing to assess.",
        "criteria": [],
        "strengths": [],
        "improvements": [
            "Engage with the round — it can only be scored on what you actually say, write, or build."
        ],
    }


def _question_text(q: QuestionBank | None) -> str:
    """Full prompt for the scorer: the task plus any constraints / acceptance criteria
    (machine-coding specs and system-design prompts carry requirements in `constraints`)."""
    if q is None:
        return ""
    text = q.description or ""
    if q.constraints:
        text += f"\n\nRequirements / acceptance criteria:\n{q.constraints}"
    return text


def _weighted_total(rounds: list[Round]) -> int | None:
    """Roll up the session score as a WEIGHTED average over every attempted (terminal) round.
    A skipped round — or a completed one with no scoreable work — counts as a hard 0, so a loop
    where most rounds were skipped is dragged down accordingly. Rounds not yet reached (still
    pending / in progress) are excluded. Returns None until at least one round is terminal."""
    num = 0.0
    den = 0.0
    for r in rounds:
        if r.status not in ("completed", "skipped"):
            continue  # not attempted yet — don't penalise
        weight = ROUND_WEIGHTS.get(r.type, 1.0)
        score = (r.feedback or {}).get("overall")  # skipped / unscored → treated as 0
        num += weight * (score or 0)
        den += weight
    return round(num / den) if den else None


def _verdict_for(overall: int) -> str:
    if overall >= 80:
        return "strong_hire"
    if overall >= 65:
        return "hire"
    if overall >= 50:
        return "lean_hire"
    return "no_hire"


def _round_out(rnd: Round, *, failed: bool = False) -> RoundScoreOut:
    fb = rnd.feedback or {}
    scored = fb.get("overall") is not None
    note = None
    if not scored:
        if rnd.status == "skipped":
            note = "You skipped this round."
        elif failed:
            note = "We couldn't finish scoring this round just now — reload the scorecard to retry."
        elif rnd.type not in SCOREABLE:
            note = "Detailed scoring for this round arrives with its agent."
        elif rnd.status != "completed":
            note = "Not completed yet."
        else:
            note = "No work was captured to score."
    return RoundScoreOut(
        id=str(rnd.id),
        type=rnd.type,
        label=rnd.label,
        status=rnd.status,
        scored=bool(scored),
        overall=fb.get("overall"),
        verdict=fb.get("verdict"),
        summary=fb.get("summary"),
        criteria=fb.get("criteria") or [],
        strengths=fb.get("strengths") or [],
        improvements=fb.get("improvements") or [],
        ideal_answer=fb.get("ideal_answer") or None,
        transcript=_transcript_for(rnd),
        code=_code_for(rnd),
        oa=_oa_breakdown(rnd),
        note=note,
    )


def _synthesis_sig(rounds: list[Round]) -> str:
    """Signature of the scored-round state — the cross-round synthesis is recomputed only when
    this changes (a new round gets scored / rescored), so we don't pay an LLM call per view."""
    return "|".join(
        sorted(
            f"{r.id}:{(r.feedback or {}).get('overall')}"
            for r in rounds
            if (r.feedback or {}).get("overall") is not None
        )
    )


def _rounds_digest(rounds: list[Round]) -> str:
    """Compact per-round summary fed to the cross-round synthesis agent."""
    lines: list[str] = []
    for r in rounds:
        fb = r.feedback or {}
        if fb.get("overall") is None:
            continue
        strengths = "; ".join((fb.get("strengths") or [])[:2]) or "—"
        improvements = "; ".join((fb.get("improvements") or [])[:2]) or "—"
        lines.append(
            f"- {r.label} ({r.type}): {fb.get('overall')}/100, {fb.get('verdict')}. "
            f"Strengths: {strengths}. To improve: {improvements}."
        )
    return "\n".join(lines)


@router.get("/scorecard", response_model=ScorecardOut)
async def get_scorecard(
    session_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    sess = await _get_session(session_id, current_user, db)
    rounds = await _session_rounds(session_id, db)
    company = get_company(sess.company_id) or {}
    company_name = company.get("name", sess.company_id)

    # Collect rounds that need scoring; fetch their questions sequentially BEFORE the
    # concurrent LLM calls (the AsyncSession isn't safe for concurrent queries).
    to_score: list[tuple[Round, str, str]] = []
    pending_commit = False
    for rnd in rounds:
        if rnd.status != "completed" or rnd.type not in SCOREABLE or (rnd.feedback or {}).get("overall") is not None:
            continue
        # A completed round with no candidate signal (e.g. a conversation where the candidate
        # never spoke) is a deterministic 0 — never sent to the LLM, so it can't be invented up.
        if not _has_candidate_signal(rnd):
            rnd.feedback = _no_signal_feedback(rnd)
            pending_commit = True
            continue
        artifact = _artifact_for(rnd)
        if not artifact:
            continue
        # For the non-technical rounds, weigh answers against the company's own values/principles.
        values = company.get("values") or []
        if values and rnd.type in {"behavioral", "hiring_manager", "hr"}:
            artifact += (
                f"\n\n{company_name}'s values / principles: {', '.join(values)}. Weigh how well the "
                "candidate demonstrated concrete evidence of these in their answers."
            )
        question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
        to_score.append((rnd, artifact, _question_text(question)))

    if pending_commit and not to_score:
        await db.commit()

    failed_ids: set[str] = set()
    if to_score:
        async def _run(rnd: Round, artifact: str, qtext: str):
            # Machine coding has no test results — use the dedicated code-review agent; every
            # other round goes through the generic scorer. Both return a RoundScore.
            score_fn = (
                machine_coding_agent.review_submission
                if rnd.type == "machine_coding"
                else scoring_agent.score_round
            )
            try:
                rs = await score_fn(
                    company=company_name,
                    level=sess.level,
                    round_type=rnd.type,
                    question=qtext,
                    artifact=artifact,
                )
                return rnd, rs
            except Exception:
                return rnd, None

        for rnd, rs in await asyncio.gather(*(_run(*t) for t in to_score)):
            if rs is not None:
                rnd.feedback = rs.model_dump()
            else:
                # The LLM call failed — leave feedback unset so it retries next view, but mark it
                # so the UI shows a "retry" note instead of the misleading "no work captured".
                failed_ids.add(str(rnd.id))
        await db.commit()

    overall = _weighted_total(rounds)  # weighted over attempted rounds; skips count as 0
    verdict = _verdict_for(overall) if overall is not None else None

    if overall is not None and sess.total_score != float(overall):
        sess.total_score = float(overall)
        await db.commit()

    # Cross-round synthesis — cached on the session, recomputed only when the scored set changes.
    synthesis: str | None = None
    focus_areas: list[str] = []
    sig = _synthesis_sig(rounds)
    if sig:  # at least one scored round
        cached = sess.summary or {}
        if cached.get("sig") == sig and cached.get("narrative"):
            synthesis = cached.get("narrative")
            focus_areas = cached.get("focus_areas") or []
        else:
            try:
                syn = await scoring_agent.synthesize_session(
                    company=company_name,
                    level=sess.level,
                    overall=overall or 0,
                    rounds_digest=_rounds_digest(rounds),
                )
                synthesis, focus_areas = syn.narrative, syn.focus_areas
                sess.summary = {"narrative": synthesis, "focus_areas": focus_areas, "sig": sig}
                await db.commit()
            except Exception:
                pass  # best-effort; the scorecard still renders without the synthesis

    round_outs = [_round_out(r, failed=str(r.id) in failed_ids) for r in rounds]
    completed = sum(1 for r in rounds if r.status == "completed")
    return ScorecardOut(
        session_id=str(sess.id),
        company_name=company_name,
        level=sess.level,
        status=sess.status,
        overall=overall,
        verdict=verdict,
        completed_rounds=completed,
        total_rounds=len(rounds),
        synthesis=synthesis,
        focus_areas=focus_areas,
        rounds=round_outs,
    )
