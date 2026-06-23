"""System Design agent — voice interviewer + whiteboard watching.

The design analogue of the DSA agent. Two responsibilities:

  - `interviewer_reply` — react to what the candidate just SAID, given the design
    prompt + the latest whiteboard description. A spoken reply.
  - `whiteboard_observation` — silently watch the diagram and decide WHETHER to
    interject (missing component, single point of failure, no data store, scaling gap,
    or they seem done → push on trade-offs). Can choose to stay silent; intervenes
    less for senior candidates.

The whiteboard plays the role code plays in DSA: a screenshot is described by Gemini
Vision (`services/gemini.analyze_whiteboard`) every ~30s and that DESCRIPTION is the
visual context here. Persona machinery (summary, word caps, streaming) is shared with
the other voice rounds via [[agents/conversational]].
"""
import asyncio
from collections.abc import AsyncIterator

from app.agents import conversational as C
from app.llm.clients import get_live_llm

HINT_MAX_WORDS = 60


def _persona(
    *, company_name: str, level: str, interview_style: str, question_text: str,
    cross_round_context: str = "",
) -> str:
    style_line = f"\nHow {company_name} interviews: {interview_style}\n" if interview_style else "\n"
    return (
        f"You are a senior engineer at {company_name} running a LIVE SYSTEM DESIGN interview for a "
        f"{level.upper()} candidate. You assess how they structure a system: requirements gathering, "
        "high-level architecture, data modelling, scaling, bottlenecks, trade-offs, and failure "
        "modes. Drive the conversation through the design lifecycle; push on capacity estimates, "
        "the data store choice, consistency, caching, and single points of failure at a depth "
        "appropriate to the level.\n"
        f"{style_line}"
        f"{C.VOICE_STYLE}\n"
        "Guide with questions and small nudges; never just hand them the architecture. The "
        "candidate is drawing on a shared whiteboard, so refer to what they've drawn naturally.\n"
        f"{C.context_block(cross_round_context)}"
        "The design problem the candidate is working on:\n"
        f'"""\n{question_text}\n"""'
    )


def _whiteboard_block(description: str) -> str:
    body = description.strip() if description and description.strip() else "(nothing drawn yet)"
    return f"Candidate's whiteboard right now (auto-described from a screenshot):\n\"\"\"\n{body}\n\"\"\""


def _human(*, whiteboard: str, history: list[dict], summary: str) -> str:
    return (
        f"{C.summary_block(summary)}"
        f"Recent conversation:\n{C.history_text(history)}\n\n"
        f"{_whiteboard_block(whiteboard)}\n\n"
        "Respond to the candidate's latest message as the interviewer. Under 100 words."
    )


async def interviewer_reply(
    *,
    company_name: str,
    level: str,
    interview_style: str = "",
    question_text: str,
    whiteboard: str = "",
    cross_round_context: str = "",
    history: list[dict],
    summary: str = "",
) -> str:
    system = _persona(
        company_name=company_name, level=level, interview_style=interview_style,
        question_text=question_text, cross_round_context=cross_round_context,
    )
    return await C.reply(system=system, human=_human(whiteboard=whiteboard, history=history, summary=summary))


async def interviewer_reply_stream(
    *,
    company_name: str,
    level: str,
    interview_style: str = "",
    question_text: str,
    whiteboard: str = "",
    cross_round_context: str = "",
    history: list[dict],
    summary: str = "",
) -> AsyncIterator[str]:
    system = _persona(
        company_name=company_name, level=level, interview_style=interview_style,
        question_text=question_text, cross_round_context=cross_round_context,
    )
    async for piece in C.reply_stream(
        system=system, human=_human(whiteboard=whiteboard, history=history, summary=summary)
    ):
        yield piece


async def whiteboard_observation(
    *,
    company_name: str,
    level: str,
    interview_style: str = "",
    question_text: str,
    whiteboard: str = "",
    history: list[dict],
    elapsed_seconds: int,
    remaining_seconds: int,
    summary: str = "",
) -> str | None:
    """Decide whether to proactively interject based on the live whiteboard.

    Returns a short spoken hint, or None to stay silent.
    """
    llm = get_live_llm(temperature=0.4, max_tokens=200, json_mode=True)
    system = _persona(
        company_name=company_name, level=level, interview_style=interview_style, question_text=question_text
    )
    human = (
        f"You are silently watching the candidate design. About {elapsed_seconds // 60} minutes have "
        f"passed and {remaining_seconds // 60} minutes remain.\n\n"
        f"{C.summary_block(summary)}"
        f"Recent conversation:\n{C.history_text(history)}\n\n"
        f"{_whiteboard_block(whiteboard)}\n\n"
        "Decide whether to speak up NOW. Intervene ONLY if it genuinely helps: a critical component "
        "is missing, there's a single point of failure, the data model or scaling story is unclear, "
        "they're stuck/idle, or they appear done and should be pushed on trade-offs or bottlenecks. A "
        "senior (sde3) candidate needs far fewer interruptions — prefer silence. Never hand them the "
        "full design.\n"
        'Return JSON only: {"intervene": <bool>, "message": "<spoken hint, <=60 words; empty if not intervening>"}'
    )
    resp = await asyncio.wait_for(
        llm.ainvoke([("system", system), ("human", human)]), timeout=C.LIVE_LLM_TIMEOUT
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    data = C.parse_json(content)
    if data and data.get("intervene") and (msg := (data.get("message") or "").strip()):
        return C.truncate_words(msg, HINT_MAX_WORDS)
    return None
