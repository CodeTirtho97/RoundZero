"""DSA round WebSocket — live voice conversation + code watching.

  WS /ws/dsa/{round_id}?token=<JWT>

STT/TTS are browser-side (Task 5); this socket carries text. On each candidate
turn the interviewer replies; every code snapshot is stored and (throttled) the
agent decides whether to interject proactively. Every spoken turn is appended to
the Redis conversation window and flushed to Postgres immediately (architectural
rule: sync on every turn, not just round end).
"""
import asyncio
import base64
import random
import uuid

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from jose import JWTError, jwt

from app.agents import (
    behavioral_agent,
    conversational,
    dsa_agent,
    system_design_agent,
    tech_resume_agent,
)
from app.cache.redis_client import (
    append_message,
    check_voice_limit,
    format_retry,
    get_last_n_messages,
    get_messages,
    get_session_state,
    _get_pool,
)
from app.config import settings
from app.data.loader import get_company
from app.db.models import InterviewSession, QuestionBank, Resume, Round, User
from app.db.session import AsyncSessionLocal
from app.rounds import conversation_state, dsa, system_design
from app.services import gemini
from app.services.conversation import persist_conversation
from app.services.timer import get_timer

router = APIRouter(tags=["voice"])

# Close codes (4000+ are app-defined).
WS_UNAUTHORIZED = 4401
WS_FORBIDDEN = 4403
WS_NOT_FOUND = 4404
WS_BAD_STATE = 4409
WS_WRONG_TYPE = 4400

HISTORY_TURNS = 10  # last-N verbatim context window
STREAM_TIMEOUT = 40.0  # overall cap on streaming one interviewer reply (incl. fallbacks)


def _is_quota_error(exc: Exception) -> bool:
    """True when the live LLM failed because the provider's rate/quota budget is spent."""
    m = str(exc).lower()
    return any(
        s in m
        for s in ("429", "rate limit", "ratelimit", "quota", "resource_exhausted", "too many requests")
    )


def _live_error_text(exc: Exception) -> str:
    """Reassuring, actionable message for a failed live turn — a quota/rate-limit wall must never
    read as 'the round is broken': the candidate can always end the round and still be scored."""
    if _is_quota_error(exc):
        return (
            "The AI interviewer has hit its usage limit for now. You can keep working and end the "
            "round whenever you're ready — your work is saved and will still be scored."
        )
    return (
        "The interviewer hit a snag responding (the AI service may be busy). Give it a moment and "
        "try again — you can also end the round anytime and it'll still be scored."
    )


_LIVE_TIMEOUT_TEXT = (
    "The interviewer took too long to respond (the AI service is slow or rate-limited right now). "
    "Try again in a moment — you can end the round anytime and it'll still be scored."
)

# Varied opening lines so the round doesn't feel scripted ({c} = company name).
_GREETINGS = [
    "Hey, good to meet you! I'm one of the engineers here at {c}, and I'll be your interviewer "
    "today. No rush, take a minute to read through the problem, and once you've got a feel for "
    "it, just talk me through how you're thinking about it before you start coding.",
    "Hi there, thanks for hopping on! I'm on the engineering team at {c} and I'll be running your "
    "coding round. Have a read of the problem whenever you're ready, then walk me through your "
    "initial approach before you dive into the code.",
    "Hey! Great to have you. I'm an engineer at {c} and I'll be your interviewer for this one. "
    "Take your time with the problem statement, and when you're ready just tell me how you'd "
    "approach it before writing anything.",
    "Hello! I'm one of the engineers at {c}, and I'll be with you for this coding round. Go ahead and "
    "read through the problem, and start by chatting me through your thinking; no need to rush "
    "straight into code.",
    "Hi, good to meet you! I'm from the engineering side at {c} and I'll be your interviewer. "
    "Whenever you're set, give the problem a read and then walk me through your first idea, "
    "and we'll take it from there.",
]


async def _user_from_token(token: str) -> User | None:
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        uid = payload.get("sub")
        if not uid:
            return None
    except JWTError:
        return None
    async with AsyncSessionLocal() as db:
        return await db.get(User, uuid.UUID(uid))


async def _persist_turn(redis, round_id: uuid.UUID, role: str, content: str) -> None:
    """Append a spoken turn and immediately flush the transcript to Postgres."""
    await append_message(redis, str(round_id), role, content)
    async with AsyncSessionLocal() as db:
        rnd = await db.get(Round, round_id)
        if rnd:
            await persist_conversation(db, rnd, redis)
            await db.commit()


async def _refresh_summary(redis, round_id: uuid.UUID, state_mod, summarize_fn) -> None:
    """Regenerate the running summary once enough turns fall outside the window.

    Generic over the round's state module (DSA vs conversational) and its agent's
    summarize function. Best-effort: a Groq failure here must not break the live round.
    """
    all_msgs = await get_messages(redis, str(round_id))
    if not await state_mod.should_resummarize(redis, str(round_id), len(all_msgs), HISTORY_TURNS):
        return
    older = all_msgs[:-HISTORY_TURNS]
    try:
        summary = await summarize_fn(older)
    except Exception:
        return
    if summary:
        await state_mod.set_summary(redis, str(round_id), summary, len(all_msgs))


async def _maybe_update_summary(redis, round_id: uuid.UUID) -> None:
    await _refresh_summary(redis, round_id, dsa, dsa_agent.summarize_conversation)


@router.websocket("/ws/dsa/{round_id}")
async def dsa_round_ws(
    websocket: WebSocket,
    round_id: uuid.UUID,
    token: str = Query(...),
):
    user = await _user_from_token(token)
    if not user:
        await websocket.close(code=WS_UNAUTHORIZED)
        return

    # Validate the round belongs to the user and is a live DSA round.
    async with AsyncSessionLocal() as db:
        rnd = await db.get(Round, round_id)
        if not rnd:
            await websocket.close(code=WS_NOT_FOUND)
            return
        sess = await db.get(InterviewSession, rnd.session_id)
        if not sess or sess.user_id != user.id:
            await websocket.close(code=WS_FORBIDDEN)
            return
        if rnd.type != "dsa":
            await websocket.close(code=WS_WRONG_TYPE)
            return
        if rnd.status != "in_progress":
            await websocket.close(code=WS_BAD_STATE)
            return
        question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
        company = get_company(sess.company_id) or {}
        company_name = company.get("name", sess.company_id)
        level = sess.level
        question_text = question.description if question else "(no question assigned)"

    redis = _get_pool()
    await websocket.accept()

    # Open with a varied templated greeting (no LLM call — saves a token round-trip).
    greeting = random.choice(_GREETINGS).format(c=company_name)

    try:
        # Send inside the try so a disconnect during the opening handshake (e.g. React
        # StrictMode's dev double-connect) is swallowed, not logged as an ASGI error.
        await _persist_turn(redis, round_id, "assistant", greeting)
        await websocket.send_json({"type": "agent_message", "text": greeting, "final": True})
        while True:
            raw = await websocket.receive_json()
            mtype = raw.get("type") if isinstance(raw, dict) else None

            if mtype == "user_message":
                text = (raw.get("text") or "").strip()
                if not text:
                    continue
                if settings.enforce_rate_limits:
                    limited, retry_after = await check_voice_limit(redis, str(user.id))
                    if limited:
                        await websocket.send_json({
                            "type": "rate_limited",
                            "text": (
                                f"Voice turn limit reached ({settings.RATE_VOICE_TURNS_PER_HOUR}/hour). "
                                f"Try again in ~{format_retry(retry_after)}."
                            ),
                            "retry_after": retry_after,
                        })
                        continue
                await _persist_turn(redis, round_id, "user", text)
                history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                summary = await dsa.get_summary(redis, str(round_id))
                snap = await dsa.get_code(redis, str(round_id)) or {}
                _t = await get_timer(redis, str(round_id))
                _elapsed = int(_t["duration_seconds"] - _t["remaining_seconds"]) if _t else 0
                _remaining = int(_t["remaining_seconds"]) if _t else 0

                # Stream the reply token-by-token so the UI shows it forming; the client
                # speaks (TTS) only on the final frame.
                async def _stream_reply() -> str:
                    acc = ""
                    async for piece in dsa_agent.interviewer_reply_stream(
                        company_name=company_name,
                        level=level,
                        question_text=question_text,
                        code=snap.get("code", ""),
                        language=snap.get("language", ""),
                        history=history,
                        summary=summary,
                        elapsed_seconds=_elapsed,
                        remaining_seconds=_remaining,
                    ):
                        acc += piece
                        await websocket.send_json(
                            {"type": "agent_message", "text": acc, "final": False}
                        )
                    return acc

                try:
                    reply = (await asyncio.wait_for(_stream_reply(), timeout=STREAM_TIMEOUT)).strip()
                except asyncio.TimeoutError:
                    await websocket.send_json({"type": "error", "text": _LIVE_TIMEOUT_TEXT})
                    continue
                except Exception as e:
                    await websocket.send_json({"type": "error", "text": _live_error_text(e)})
                    continue

                if not reply:
                    await websocket.send_json({
                        "type": "error",
                        "text": "The interviewer didn't have a response just then. Try rephrasing.",
                    })
                    continue
                await _persist_turn(redis, round_id, "assistant", reply)
                await websocket.send_json({"type": "agent_message", "text": reply, "final": True})
                await _maybe_update_summary(redis, round_id)

            elif mtype == "code_update":
                language = raw.get("language") or ""
                code = raw.get("code") or ""
                await dsa.save_code(redis, str(round_id), language, code)

                timer = await get_timer(redis, str(round_id))
                if timer and timer["expired"]:
                    msg = "That's time on this round. Let's wrap up, go ahead and submit what you have."
                    await _persist_turn(redis, round_id, "assistant", msg)
                    await websocket.send_json({"type": "agent_message", "text": msg, "final": True})
                elif await dsa.claim_observation_slot(redis, str(round_id)):
                    # Proactive interjection: the interviewer watches the code and speaks up UNPROMPTED
                    # if the candidate seems stuck, off-track, or done — like a real interviewer. It's
                    # token-budgeted by the observation throttle and mostly stays silent (the agent
                    # decides). Distinct from the graded "I'm stuck" lifeline, so it is NOT counted as a
                    # hint. Best-effort: a quota/rate-limit or any error just stays silent (no nagging).
                    history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                    summary = await dsa.get_summary(redis, str(round_id))
                    elapsed = int(timer["duration_seconds"] - timer["remaining_seconds"]) if timer else 0
                    remaining = int(timer["remaining_seconds"]) if timer else 0
                    try:
                        nudge = await dsa_agent.code_observation(
                            company_name=company_name,
                            level=level,
                            question_text=question_text,
                            code=code,
                            language=language,
                            history=history,
                            elapsed_seconds=elapsed,
                            remaining_seconds=remaining,
                            summary=summary,
                        )
                    except Exception:
                        nudge = None
                    if nudge:
                        await _persist_turn(redis, round_id, "assistant", nudge)
                        await websocket.send_json({"type": "agent_message", "text": nudge, "final": True})

            elif mtype == "request_hint":
                # The client asks for a hint only when the candidate has been idle a while
                # or the AI has been quiet — so this is intentionally un-throttled here.
                snap = await dsa.get_code(redis, str(round_id)) or {}
                history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                summary = await dsa.get_summary(redis, str(round_id))
                timer = await get_timer(redis, str(round_id))
                elapsed = int(timer["duration_seconds"] - timer["remaining_seconds"]) if timer else 0
                remaining = int(timer["remaining_seconds"]) if timer else 0
                try:
                    hint = await dsa_agent.code_observation(
                        company_name=company_name,
                        level=level,
                        question_text=question_text,
                        code=snap.get("code", ""),
                        language=snap.get("language", ""),
                        history=history,
                        elapsed_seconds=elapsed,
                        remaining_seconds=remaining,
                        summary=summary,
                    )
                except Exception:
                    hint = None
                if hint:
                    await _persist_turn(redis, round_id, "assistant", hint)
                    # Count it — this is the graded "I'm stuck" lifeline; hints lower the bar met.
                    await dsa.incr_hints_used(redis, str(round_id))
                    await websocket.send_json({"type": "hint", "text": hint})

            elif mtype == "ping":
                await websocket.send_json({"type": "pong"})
            # unknown message types are ignored

    except WebSocketDisconnect:
        # Conversation is already synced per-turn; nothing more to flush.
        return


# ── conversational rounds (behavioral / technical_resume / hiring_manager / hr) ──
#
# Same live-voice loop as DSA, minus code watching and proactive hints. One socket
# serves all four; the agent + persona is picked by round type.

CONVERSATIONAL_TYPES = {"behavioral", "technical_resume", "hiring_manager", "hr"}

# Varied opening lines per round type ({c} = company name) — templated, no LLM call.
_CONV_GREETINGS: dict[str, list[str]] = {
    "behavioral": [
        "Hey, thanks for joining! I'm an engineer here at {c} and I'll be running your behavioral "
        "round. I just want to hear about your experience, real situations you've been in. To kick "
        "us off, tell me about a project you owned end to end that you're proud of.",
        "Hi there! Good to meet you. I'm on the team at {c} and this round is all about how you work "
        "with people and handle real situations. Let's start easy, walk me through a time you had to "
        "deal with a tough technical decision on a team.",
    ],
    "hiring_manager": [
        "Hey, great to meet you! I'm the hiring manager for the team here at {c}. I'd love to get a "
        "feel for how you work. To start, tell me about a project where you really drove the outcome.",
        "Hi! Thanks for taking the time. I'm the manager you'd be working with at {c}. Let's chat "
        "about your experience, start me off with something you built recently that you're proud of.",
    ],
    "hr": [
        "Hi, lovely to meet you! I'm from the people team at {c}. This is a relaxed chat, I mostly "
        "want to understand what you're looking for. So, what's drawing you to {c} right now?",
    ],
    "technical_resume": [
        "Hey, good to meet you! I'm an engineer at {c} and I've had a look through your resume. I'd "
        "love to go deep on the work you've actually done. Pick a project you're most proud of and "
        "walk me through it, what it does and the key technical decisions you made.",
        "Hi there! I'm on the engineering side at {c} and I've read over your background. Let's dig "
        "into the real technical stuff. Start me off with a project you owned and the hardest "
        "engineering problem you hit on it.",
    ],
}


def _conv_greeting(round_type: str, company_name: str) -> str:
    options = _CONV_GREETINGS.get(round_type) or _CONV_GREETINGS["behavioral"]
    return random.choice(options).format(c=company_name)


@router.websocket("/ws/conversation/{round_id}")
async def conversation_round_ws(
    websocket: WebSocket,
    round_id: uuid.UUID,
    token: str = Query(...),
):
    user = await _user_from_token(token)
    if not user:
        await websocket.close(code=WS_UNAUTHORIZED)
        return

    # Validate the round belongs to the user and is a live conversational round.
    async with AsyncSessionLocal() as db:
        rnd = await db.get(Round, round_id)
        if not rnd:
            await websocket.close(code=WS_NOT_FOUND)
            return
        sess = await db.get(InterviewSession, rnd.session_id)
        if not sess or sess.user_id != user.id:
            await websocket.close(code=WS_FORBIDDEN)
            return
        if rnd.type not in CONVERSATIONAL_TYPES:
            await websocket.close(code=WS_WRONG_TYPE)
            return
        if rnd.status != "in_progress":
            await websocket.close(code=WS_BAD_STATE)
            return

        company = get_company(sess.company_id) or {}
        company_name = company.get("name", sess.company_id)
        interview_style = company.get("interview_style", "")
        company_values = company.get("values", [])
        bar_raiser = bool(company.get("bar_raiser", False))
        level = sess.level
        round_type = rnd.type

        # technical_resume is resume-driven; everyone else uses the seeded prompt (if any).
        prompt = ""
        resume_data: dict | None = None
        if round_type == "technical_resume":
            if sess.resume_id:
                resume = await db.get(Resume, sess.resume_id)
                resume_data = resume.parsed_data if resume else None
        else:
            question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
            prompt = question.description if question else ""

    redis = _get_pool()
    await websocket.accept()

    state = await get_session_state(redis, str(sess.id))
    cross_ctx = (state or {}).get("cross_round_context", "")

    def _stream_pieces(history: list[dict], summary: str):
        """Dispatch to the right agent's streaming reply for this round type."""
        if round_type == "technical_resume":
            return tech_resume_agent.interviewer_reply_stream(
                company_name=company_name, level=level, interview_style=interview_style,
                resume=resume_data, cross_round_context=cross_ctx, history=history, summary=summary,
            )
        return behavioral_agent.interviewer_reply_stream(
            company_name=company_name, level=level, round_type=round_type,
            interview_style=interview_style, prompt=prompt, cross_round_context=cross_ctx,
            values=company_values, bar_raiser=bar_raiser,
            history=history, summary=summary,
        )

    # Open with a varied templated greeting (no LLM call — saves a token round-trip).
    greeting = _conv_greeting(round_type, company_name)

    try:
        # Send inside the try so a disconnect during the opening handshake (e.g. React
        # StrictMode's dev double-connect) is swallowed, not logged as an ASGI error.
        await _persist_turn(redis, round_id, "assistant", greeting)
        await websocket.send_json({"type": "agent_message", "text": greeting, "final": True})
        while True:
            raw = await websocket.receive_json()
            mtype = raw.get("type") if isinstance(raw, dict) else None

            if mtype == "user_message":
                text = (raw.get("text") or "").strip()
                if not text:
                    continue
                if settings.enforce_rate_limits:
                    limited, retry_after = await check_voice_limit(redis, str(user.id))
                    if limited:
                        await websocket.send_json({
                            "type": "rate_limited",
                            "text": (
                                f"Voice turn limit reached ({settings.RATE_VOICE_TURNS_PER_HOUR}/hour). "
                                f"Try again in ~{format_retry(retry_after)}."
                            ),
                            "retry_after": retry_after,
                        })
                        continue
                await _persist_turn(redis, round_id, "user", text)
                history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                summary = await conversation_state.get_summary(redis, str(round_id))

                async def _stream_reply() -> str:
                    acc = ""
                    async for piece in _stream_pieces(history, summary):
                        acc += piece
                        await websocket.send_json(
                            {"type": "agent_message", "text": acc, "final": False}
                        )
                    return acc

                try:
                    reply = (await asyncio.wait_for(_stream_reply(), timeout=STREAM_TIMEOUT)).strip()
                except asyncio.TimeoutError:
                    await websocket.send_json({"type": "error", "text": _LIVE_TIMEOUT_TEXT})
                    continue
                except Exception as e:
                    await websocket.send_json({"type": "error", "text": _live_error_text(e)})
                    continue

                if not reply:
                    await websocket.send_json({
                        "type": "error",
                        "text": "The interviewer didn't have a response just then. Try rephrasing.",
                    })
                    continue
                reply = conversational.truncate_words(reply, conversational.REPLY_MAX_WORDS)
                await _persist_turn(redis, round_id, "assistant", reply)
                await websocket.send_json({"type": "agent_message", "text": reply, "final": True})
                await _refresh_summary(
                    redis, round_id, conversation_state, conversational.summarize_conversation
                )

            elif mtype == "ping":
                await websocket.send_json({"type": "pong"})
            # unknown message types are ignored

    except WebSocketDisconnect:
        return


# ── System Design round (voice + Excalidraw whiteboard via Gemini Vision) ────────
#
# Like DSA, but the candidate draws instead of codes. A screenshot is pushed every ~30s
# (`whiteboard_update`), described by Gemini Vision (throttled), and that description is
# the visual context the agent reasons over. Hints are request-driven (same as DSA).

_SD_GREETINGS = [
    "Hey, good to meet you! I'm an engineer here at {c} and I'll be running your system design "
    "round. Take a moment to read the prompt, then let's start with the requirements, what are we "
    "actually building and what scale are we targeting? Use the whiteboard however helps you think.",
    "Hi there, thanks for joining! I'm on the engineering team at {c} and I'll be your interviewer "
    "for this design round. Have a read of the problem, and let's begin by scoping it out, the "
    "functional and non-functional requirements, before we draw anything.",
    "Hello! Great to have you. I'm an engineer at {c} and I'll be with you for this system design "
    "round. Whenever you're ready, walk me through how you'd frame the problem, and feel free to "
    "sketch on the whiteboard as you go.",
]


@router.websocket("/ws/system_design/{round_id}")
async def system_design_round_ws(
    websocket: WebSocket,
    round_id: uuid.UUID,
    token: str = Query(...),
):
    user = await _user_from_token(token)
    if not user:
        await websocket.close(code=WS_UNAUTHORIZED)
        return

    async with AsyncSessionLocal() as db:
        rnd = await db.get(Round, round_id)
        if not rnd:
            await websocket.close(code=WS_NOT_FOUND)
            return
        sess = await db.get(InterviewSession, rnd.session_id)
        if not sess or sess.user_id != user.id:
            await websocket.close(code=WS_FORBIDDEN)
            return
        if rnd.type != "system_design":
            await websocket.close(code=WS_WRONG_TYPE)
            return
        if rnd.status != "in_progress":
            await websocket.close(code=WS_BAD_STATE)
            return
        question = await db.get(QuestionBank, rnd.question_id) if rnd.question_id else None
        company = get_company(sess.company_id) or {}
        company_name = company.get("name", sess.company_id)
        interview_style = company.get("interview_style", "")
        level = sess.level
        question_text = question.description if question else "(no question assigned)"

    redis = _get_pool()
    await websocket.accept()

    state = await get_session_state(redis, str(sess.id))
    cross_ctx = (state or {}).get("cross_round_context", "")

    greeting = random.choice(_SD_GREETINGS).format(c=company_name)

    try:
        # Send inside the try so a disconnect during the opening handshake (e.g. React
        # StrictMode's dev double-connect) is swallowed, not logged as an ASGI error.
        await _persist_turn(redis, round_id, "assistant", greeting)
        await websocket.send_json({"type": "agent_message", "text": greeting, "final": True})
        while True:
            raw = await websocket.receive_json()
            mtype = raw.get("type") if isinstance(raw, dict) else None

            if mtype == "user_message":
                text = (raw.get("text") or "").strip()
                if not text:
                    continue
                if settings.enforce_rate_limits:
                    limited, retry_after = await check_voice_limit(redis, str(user.id))
                    if limited:
                        await websocket.send_json({
                            "type": "rate_limited",
                            "text": (
                                f"Voice turn limit reached ({settings.RATE_VOICE_TURNS_PER_HOUR}/hour). "
                                f"Try again in ~{format_retry(retry_after)}."
                            ),
                            "retry_after": retry_after,
                        })
                        continue
                await _persist_turn(redis, round_id, "user", text)
                history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                summary = await conversation_state.get_summary(redis, str(round_id))
                whiteboard = await system_design.get_whiteboard_desc(redis, str(round_id))

                async def _stream_reply() -> str:
                    acc = ""
                    async for piece in system_design_agent.interviewer_reply_stream(
                        company_name=company_name,
                        level=level,
                        interview_style=interview_style,
                        question_text=question_text,
                        whiteboard=whiteboard,
                        cross_round_context=cross_ctx,
                        history=history,
                        summary=summary,
                    ):
                        acc += piece
                        await websocket.send_json(
                            {"type": "agent_message", "text": acc, "final": False}
                        )
                    return acc

                try:
                    reply = (await asyncio.wait_for(_stream_reply(), timeout=STREAM_TIMEOUT)).strip()
                except asyncio.TimeoutError:
                    await websocket.send_json({"type": "error", "text": _LIVE_TIMEOUT_TEXT})
                    continue
                except Exception as e:
                    await websocket.send_json({"type": "error", "text": _live_error_text(e)})
                    continue

                if not reply:
                    await websocket.send_json({
                        "type": "error",
                        "text": "The interviewer didn't have a response just then. Try rephrasing.",
                    })
                    continue
                await _persist_turn(redis, round_id, "assistant", reply)
                await websocket.send_json({"type": "agent_message", "text": reply, "final": True})
                await _refresh_summary(
                    redis, round_id, conversation_state, conversational.summarize_conversation
                )

            elif mtype == "whiteboard_update":
                # Base64 PNG of the Excalidraw canvas. Describe it via Gemini (throttled) and
                # store the description; best-effort — a vision failure must not break the round.
                image_b64 = raw.get("image") or ""
                if not image_b64:
                    continue
                if not await system_design.claim_analysis_slot(redis, str(round_id)):
                    continue
                try:
                    image_bytes = base64.b64decode(image_b64)
                    description = await asyncio.wait_for(
                        gemini.analyze_whiteboard(image_bytes), timeout=conversational.LIVE_LLM_TIMEOUT
                    )
                except Exception:
                    description = ""
                if description:
                    await system_design.save_whiteboard_desc(redis, str(round_id), description)

                timer = await get_timer(redis, str(round_id))
                if timer and timer["expired"]:
                    msg = "That's time on this round. Let's wrap up, talk me through where you'd take the design next."
                    await _persist_turn(redis, round_id, "assistant", msg)
                    await websocket.send_json({"type": "agent_message", "text": msg, "final": True})

            elif mtype == "request_hint":
                history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                summary = await conversation_state.get_summary(redis, str(round_id))
                whiteboard = await system_design.get_whiteboard_desc(redis, str(round_id))
                timer = await get_timer(redis, str(round_id))
                elapsed = int(timer["duration_seconds"] - timer["remaining_seconds"]) if timer else 0
                remaining = int(timer["remaining_seconds"]) if timer else 0
                try:
                    hint = await system_design_agent.whiteboard_observation(
                        company_name=company_name,
                        level=level,
                        interview_style=interview_style,
                        question_text=question_text,
                        whiteboard=whiteboard,
                        history=history,
                        elapsed_seconds=elapsed,
                        remaining_seconds=remaining,
                        summary=summary,
                    )
                except Exception:
                    hint = None
                if hint:
                    await _persist_turn(redis, round_id, "assistant", hint)
                    # Count it — graded "I'm stuck" lifeline (same as DSA).
                    await dsa.incr_hints_used(redis, str(round_id))
                    await websocket.send_json({"type": "hint", "text": hint})

            elif mtype == "ping":
                await websocket.send_json({"type": "pong"})
            # unknown message types are ignored

    except WebSocketDisconnect:
        return
