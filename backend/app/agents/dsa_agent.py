"""DSA agent — voice interviewer + live code watching.

Two responsibilities, both backed by Groq:

  - `interviewer_reply`  — react to what the candidate just said (their transcribed
    voice turn), given the problem + the latest code snapshot. A spoken reply.
  - `code_observation`   — silently watch the code and decide WHETHER to interject
    proactively (stuck, wrong path, finished → prompt to test). This is the agentic
    bit: it can choose to stay silent, and intervenes less for senior candidates.

Context = the problem statement + a running summary of older turns + the last 10
conversation turns (verbatim). Older turns are condensed into the summary rather
than sent in full, to stay under Groq's token cap (see [[project-groq-quota]]).
"""
import json
import re

from app.llm.clients import get_groq_llm

REPLY_MAX_WORDS = 100   # voice constraint — replies are spoken aloud
HINT_MAX_WORDS = 60
SUMMARY_MAX_WORDS = 120


def _truncate_words(text: str, limit: int) -> str:
    words = text.split()
    if len(words) <= limit:
        return text
    return " ".join(words[:limit]).rstrip(".,;: ") + "…"


def _parse_json(text: str) -> dict | None:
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


def _persona(company_name: str, level: str, question_text: str) -> str:
    return (
        f"You are a senior software engineer at {company_name} conducting a LIVE DSA coding "
        f"interview for a {level.upper()} candidate. You are warm but rigorous. You are speaking "
        "out loud, so: keep it under 100 words, conversational, no markdown, no code blocks, no "
        "lists. Guide with questions and small hints — NEVER reveal the full solution or write the "
        "code for them. The problem the candidate is working on:\n"
        f'"""\n{question_text}\n"""'
    )


def _history_text(history: list[dict]) -> str:
    if not history:
        return "(no conversation yet)"
    return "\n".join(f"{m['role']}: {m['content']}" for m in history)


def _code_block(code: str, language: str) -> str:
    return f"Candidate's current code ({language or 'unknown'}):\n```\n{code or '(empty — nothing written yet)'}\n```"


def _summary_block(summary: str) -> str:
    return f"Summary of earlier discussion:\n{summary}\n\n" if summary else ""


async def summarize_conversation(older_messages: list[dict]) -> str:
    """Condense the turns that have fallen outside the verbatim window into a
    concise running summary (regenerated fresh from all older turns)."""
    if not older_messages:
        return ""
    llm = get_groq_llm(temperature=0.2, max_tokens=300)
    human = (
        f"Earlier interview conversation:\n{_history_text(older_messages)}\n\n"
        "Write an updated running summary of the interview so far in <=120 words: the "
        "candidate's approach, key decisions, mistakes, hints already given, and progress. "
        "Plain prose, no preamble."
    )
    resp = await llm.ainvoke(
        [
            ("system", "You compress an ongoing technical interview into a concise running summary."),
            ("human", human),
        ]
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    return _truncate_words(content.strip(), SUMMARY_MAX_WORDS)


async def interviewer_reply(
    *,
    company_name: str,
    level: str,
    question_text: str,
    code: str,
    language: str,
    history: list[dict],
    summary: str = "",
) -> str:
    """Spoken reply to the candidate's latest turn (last item in `history`)."""
    llm = get_groq_llm(temperature=0.5, max_tokens=300)
    system = _persona(company_name, level, question_text)
    human = (
        f"{_summary_block(summary)}"
        f"Recent conversation:\n{_history_text(history)}\n\n"
        f"{_code_block(code, language)}\n\n"
        "Respond to the candidate's latest message as the interviewer. Under 100 words."
    )
    resp = await llm.ainvoke([("system", system), ("human", human)])
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    return _truncate_words(content.strip(), REPLY_MAX_WORDS)


async def code_observation(
    *,
    company_name: str,
    level: str,
    question_text: str,
    code: str,
    language: str,
    history: list[dict],
    elapsed_seconds: int,
    remaining_seconds: int,
    summary: str = "",
) -> str | None:
    """Decide whether to proactively interject based on the live code.

    Returns a short spoken hint, or None to stay silent.
    """
    llm = get_groq_llm(temperature=0.4, max_tokens=200, json_mode=True)
    system = _persona(company_name, level, question_text)
    human = (
        f"You are silently watching the candidate code. About {elapsed_seconds // 60} minutes have "
        f"passed and {remaining_seconds // 60} minutes remain.\n\n"
        f"{_summary_block(summary)}"
        f"Recent conversation:\n{_history_text(history)}\n\n"
        f"{_code_block(code, language)}\n\n"
        "Decide whether to speak up NOW. Intervene ONLY if it genuinely helps: the candidate seems "
        "stuck or idle, is heading down a clearly wrong path, made a notable bug, or appears done and "
        "should be nudged to test/handle edge cases or discuss complexity. A senior (sde3) candidate "
        "needs far fewer interruptions — prefer silence. Never reveal the solution.\n"
        'Return JSON only: {"intervene": <bool>, "message": "<spoken hint, <=60 words; empty if not intervening>"}'
    )
    resp = await llm.ainvoke([("system", system), ("human", human)])
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    data = _parse_json(content)
    if data and data.get("intervene") and (msg := (data.get("message") or "").strip()):
        return _truncate_words(msg, HINT_MAX_WORDS)
    return None
