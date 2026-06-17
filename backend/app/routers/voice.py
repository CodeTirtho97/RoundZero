"""DSA round WebSocket — live voice conversation + code watching.

  WS /ws/dsa/{round_id}?token=<JWT>

STT/TTS are browser-side (Task 5); this socket carries text. On each candidate
turn the interviewer replies; every code snapshot is stored and (throttled) the
agent decides whether to interject proactively. Every spoken turn is appended to
the Redis conversation window and flushed to Postgres immediately (architectural
rule: sync on every turn, not just round end).
"""
import uuid

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from jose import JWTError, jwt

from app.agents import dsa_agent
from app.cache.redis_client import (
    append_message,
    check_voice_limit,
    format_retry,
    get_last_n_messages,
    get_messages,
    _get_pool,
)
from app.config import settings
from app.data.loader import get_company
from app.db.models import InterviewSession, QuestionBank, Round, User
from app.db.session import AsyncSessionLocal
from app.rounds import dsa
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


async def _maybe_update_summary(redis, round_id: uuid.UUID) -> None:
    """Regenerate the running summary once enough turns fall outside the window.

    Best-effort: a Groq failure here must not break the live round.
    """
    all_msgs = await get_messages(redis, str(round_id))
    if not await dsa.should_resummarize(redis, str(round_id), len(all_msgs), HISTORY_TURNS):
        return
    older = all_msgs[:-HISTORY_TURNS]
    try:
        summary = await dsa_agent.summarize_conversation(older)
    except Exception:
        return
    if summary:
        await dsa.set_summary(redis, str(round_id), summary, len(all_msgs))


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

    # Open with a templated greeting (no LLM call — saves a token round-trip).
    greeting = (
        f"Hi! I'm your interviewer from {company_name}. Take a moment to read the problem, "
        "then walk me through your initial approach before you start coding."
    )
    await _persist_turn(redis, round_id, "assistant", greeting)
    await websocket.send_json({"type": "agent_message", "text": greeting, "final": False})

    try:
        while True:
            raw = await websocket.receive_json()
            mtype = raw.get("type") if isinstance(raw, dict) else None

            if mtype == "user_message":
                text = (raw.get("text") or "").strip()
                if not text:
                    continue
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
                try:
                    reply = await dsa_agent.interviewer_reply(
                        company_name=company_name,
                        level=level,
                        question_text=question_text,
                        code=snap.get("code", ""),
                        language=snap.get("language", ""),
                        history=history,
                        summary=summary,
                    )
                except Exception:
                    await websocket.send_json(
                        {"type": "error", "text": "The interviewer is briefly unavailable — please continue."}
                    )
                    continue
                await _persist_turn(redis, round_id, "assistant", reply)
                await websocket.send_json({"type": "agent_message", "text": reply, "final": False})
                await _maybe_update_summary(redis, round_id)

            elif mtype == "code_update":
                language = raw.get("language") or ""
                code = raw.get("code") or ""
                await dsa.save_code(redis, str(round_id), language, code)

                timer = await get_timer(redis, str(round_id))
                if timer and timer["expired"]:
                    msg = "That's time on this round. Let's wrap up — go ahead and submit what you have."
                    await _persist_turn(redis, round_id, "assistant", msg)
                    await websocket.send_json({"type": "agent_message", "text": msg, "final": True})
                    continue

                # Proactive observation — throttled so we don't fire on every snapshot.
                if await dsa.claim_observation_slot(redis, str(round_id)):
                    history = await get_last_n_messages(redis, str(round_id), HISTORY_TURNS)
                    summary = await dsa.get_summary(redis, str(round_id))
                    elapsed = int(timer["duration_seconds"] - timer["remaining_seconds"]) if timer else 0
                    remaining = int(timer["remaining_seconds"]) if timer else 0
                    try:
                        hint = await dsa_agent.code_observation(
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
                        hint = None
                    if hint:
                        await _persist_turn(redis, round_id, "assistant", hint)
                        await websocket.send_json({"type": "hint", "text": hint})

            elif mtype == "ping":
                await websocket.send_json({"type": "pong"})
            # unknown message types are ignored

    except WebSocketDisconnect:
        # Conversation is already synced per-turn; nothing more to flush.
        return
