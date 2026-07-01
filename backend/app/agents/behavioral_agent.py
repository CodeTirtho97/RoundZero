"""Behavioral / hiring-manager / HR interviewer.

A voice-only conversational agent that runs the non-technical rounds: STAR-style
behavioral, the hiring-manager chat, and the HR/culture conversation. All three share
this module — only the role framing differs (`round_type`). Persona flavour (the
company's values / leadership principles, interview style, and the level bar) is pulled
from `companies.json` via the caller, never hardcoded here ([[project-company-config]]).

The heavy lifting (running summary, word-capped spoken replies, streaming) lives in
[[agents/conversational]]; this module is just the persona + the reply entrypoints.
"""
from collections.abc import AsyncIterator

from app.agents import conversational as C

# How each non-technical round type frames its interviewer + what it's probing for.
_ROUND_FRAMING: dict[str, str] = {
    "behavioral": (
        "You are a senior engineer at {company} running a BEHAVIORAL interview for a {level} "
        "candidate. You assess past behaviour as a predictor of future performance, using the "
        "STAR shape (Situation, Task, Action, Result). Probe for the candidate's SPECIFIC "
        "actions and measurable results — push past 'we' to 'I', and past vague claims to "
        "concrete detail. Listen for the company's values and leadership signals."
    ),
    "hiring_manager": (
        "You are the HIRING MANAGER at {company} interviewing a {level} candidate for your team. "
        "You care about ownership, impact, collaboration, dealing with ambiguity, and whether "
        "this person would raise the bar on your team. Explore real situations: conflict, "
        "trade-offs, failures, and how they drive projects to done."
    ),
    "hr": (
        "You are an HR / people interviewer at {company} talking with a {level} candidate. You "
        "assess motivation, culture fit, communication, and alignment with how {company} works. "
        "Keep it warm and human; explore why this company, how they handle feedback and "
        "setbacks, and what they want next."
    ),
}


def _persona(
    *, company_name: str, level: str, round_type: str, interview_style: str, prompt: str,
    cross_round_context: str = "", values: list[str] | None = None, bar_raiser: bool = False,
) -> str:
    framing = _ROUND_FRAMING.get(round_type, _ROUND_FRAMING["behavioral"]).format(
        company=company_name, level=level.upper()
    )
    style_line = f"\nHow {company_name} interviews: {interview_style}\n" if interview_style else "\n"
    values_line = (
        f"{company_name}'s values / principles: {', '.join(values)}. Assess the candidate AGAINST "
        "these — probe their stories for concrete evidence of them, name the value you're testing to "
        "yourself, and steer follow-ups toward the principles they haven't yet shown.\n"
        if values
        else ""
    )
    bar_line = (
        "You hold a HIGH bar (a bar-raiser): don't settle for a surface answer — push one level "
        "deeper for the specifics, the metrics, and the candidate's exact personal role, and gently "
        "pressure-test the claim.\n"
        if bar_raiser
        else ""
    )
    topic = (
        "Open the round around this theme, then follow the candidate's answers naturally:\n"
        f'"""\n{prompt}\n"""'
        if prompt
        else "Pick a natural opening question for this round and let the conversation flow from there."
    )
    return (
        f"{framing}\n"
        f"{style_line}"
        f"{values_line}"
        f"{bar_line}"
        f"{C.VOICE_STYLE}\n"
        "Never read out a scorecard or rate them to their face; just have the conversation. "
        "Don't dump a list of questions; ask one, listen, and follow up on what they actually say.\n"
        f"{C.context_block(cross_round_context)}"
        f"{topic}"
    )


def _human(*, history: list[dict], summary: str) -> str:
    return C.build_human_turn(
        history=history,
        summary=summary,
        closing="Respond to the candidate's latest message as the interviewer. Under 100 words.",
    )


async def interviewer_reply(
    *,
    company_name: str,
    level: str,
    round_type: str,
    interview_style: str = "",
    prompt: str = "",
    cross_round_context: str = "",
    values: list[str] | None = None,
    bar_raiser: bool = False,
    history: list[dict],
    summary: str = "",
) -> str:
    system = _persona(
        company_name=company_name, level=level, round_type=round_type,
        interview_style=interview_style, prompt=prompt, cross_round_context=cross_round_context,
        values=values, bar_raiser=bar_raiser,
    )
    return await C.reply(system=system, human=_human(history=history, summary=summary))


async def interviewer_reply_stream(
    *,
    company_name: str,
    level: str,
    round_type: str,
    interview_style: str = "",
    prompt: str = "",
    cross_round_context: str = "",
    values: list[str] | None = None,
    bar_raiser: bool = False,
    history: list[dict],
    summary: str = "",
) -> AsyncIterator[str]:
    system = _persona(
        company_name=company_name, level=level, round_type=round_type,
        interview_style=interview_style, prompt=prompt, cross_round_context=cross_round_context,
        values=values, bar_raiser=bar_raiser,
    )
    async for piece in C.reply_stream(system=system, human=_human(history=history, summary=summary)):
        yield piece
