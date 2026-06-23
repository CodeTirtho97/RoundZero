"""Shared engine for voice-only conversational rounds.

Behavioral, technical-resume, hiring-manager and HR rounds are all the same shape: a
spoken back-and-forth with the candidate, no code and no whiteboard. They differ only
in PERSONA. This module owns the machinery they share — the running summary, the
spoken-reply word cap, and the streaming/non-streaming Groq calls — so each agent is
just a persona builder on top of it.

Context = the round's topic/prompt + a running summary of older turns + the last 10
turns verbatim (older turns are condensed into the summary to stay under Groq's token
cap — see [[project-groq-quota]]). Mirrors the DSA agent, minus code watching.
"""
import asyncio
import json
import re
from collections.abc import AsyncIterator

from app.llm.clients import get_live_llm

REPLY_MAX_WORDS = 100   # voice constraint — replies are spoken aloud
SUMMARY_MAX_WORDS = 120
# Hard cap on a live LLM turn — a slow/rate-limited Groq call must fail fast and surface
# an error rather than hang the conversation ("Thinking…" forever).
LIVE_LLM_TIMEOUT = 20.0


def truncate_words(text: str, limit: int) -> str:
    words = text.split()
    if len(words) <= limit:
        return text
    return " ".join(words[:limit]).rstrip(".,;: ") + "…"


def parse_json(text: str) -> dict | None:
    cleaned = re.sub(r"```(?:json)?\s*|\s*```", "", text).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except json.JSONDecodeError:
                return None
        return None


def history_text(history: list[dict]) -> str:
    if not history:
        return "(no conversation yet)"
    return "\n".join(f"{m['role']}: {m['content']}" for m in history)


def summary_block(summary: str) -> str:
    return f"Summary of earlier discussion:\n{summary}\n\n" if summary else ""


def context_block(cross_round_context: str) -> str:
    """Render the orchestrator's cross-round brief for a persona, or '' if there is none."""
    if not cross_round_context or not cross_round_context.strip():
        return ""
    return (
        "\nContext from earlier rounds in this interview loop (use it to make the conversation feel "
        "connected — reference it naturally where relevant and don't re-ask what's already been "
        f'covered):\n"""\n{cross_round_context.strip()}\n"""\n'
    )


# Shared voice-persona rules — how an interviewer should SOUND out loud. Each agent
# prepends its own role/expertise and appends the round-specific topic.
VOICE_STYLE = (
    "Talk like a real person on a video call — warm, natural, and human, never scripted "
    "or robotic.\n"
    "How you speak (you are talking OUT LOUD): under 100 words, plain conversational "
    "sentences, contractions, no markdown, no code blocks, no bullet points, no headings, "
    "no stage directions. Avoid em dashes (—); use commas or full stops instead.\n"
    "Sound like an actual interviewer: react to what they actually just said; acknowledge "
    "good points briefly and genuinely ('yeah, that makes sense', 'nice', 'okay, got it'); "
    "and VARY how you open — never start two turns the same way. Ask ONE focused question "
    "at a time, and don't be afraid to leave a short reaction as the whole reply. Be warm "
    "but probing — dig into specifics, follow up on vague answers, and keep the conversation "
    "moving."
)


async def summarize_conversation(older_messages: list[dict]) -> str:
    """Condense the turns that have fallen outside the verbatim window into a concise
    running summary (regenerated fresh from all older turns)."""
    if not older_messages:
        return ""
    llm = get_live_llm(temperature=0.2, max_tokens=300)
    human = (
        f"Earlier interview conversation:\n{history_text(older_messages)}\n\n"
        "Write an updated running summary of the interview so far in <=120 words: the topics "
        "covered, what the candidate has claimed/described, notable strengths or red flags, and "
        "any threads worth following up on. Plain prose, no preamble."
    )
    resp = await llm.ainvoke(
        [
            ("system", "You compress an ongoing interview conversation into a concise running summary."),
            ("human", human),
        ]
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    return truncate_words(content.strip(), SUMMARY_MAX_WORDS)


async def reply(*, system: str, human: str) -> str:
    """One spoken interviewer reply (non-streaming), word-capped for voice."""
    llm = get_live_llm(temperature=0.6, max_tokens=300)
    resp = await asyncio.wait_for(
        llm.ainvoke([("system", system), ("human", human)]), timeout=LIVE_LLM_TIMEOUT
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    return truncate_words(content.strip(), REPLY_MAX_WORDS)


async def reply_stream(*, system: str, human: str) -> AsyncIterator[str]:
    """Stream the interviewer's reply token-by-token (LangChain `.astream`).

    Yields text pieces as they arrive so the UI can show the reply forming. The caller
    owns the overall timeout and the spoken (TTS) turn once complete.
    """
    llm = get_live_llm(temperature=0.6, max_tokens=300)
    async for chunk in llm.astream([("system", system), ("human", human)]):
        text = chunk.content if isinstance(chunk.content, str) else str(chunk.content)
        if text:
            yield text


def build_human_turn(*, history: list[dict], summary: str, closing: str) -> str:
    """Assemble the human-message context block shared by every conversational agent."""
    return (
        f"{summary_block(summary)}"
        f"Recent conversation:\n{history_text(history)}\n\n"
        f"{closing}"
    )
