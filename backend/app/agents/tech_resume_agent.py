"""Technical-resume interviewer — resume-aware deep dives + CS fundamentals.

A voice-only conversational agent that probes the candidate's actual projects and
experience (from the parsed resume) and tests the CS fundamentals behind their stack.
This round is resume-specific, so it is never seeded — the resume itself is the prompt.

Persona machinery (running summary, word-capped spoken replies, streaming) lives in
[[agents/conversational]]; here we build the persona from the parsed resume + company
interview style.
"""
from collections.abc import AsyncIterator

from app.agents import conversational as C

_MAX_PROJECTS = 4
_MAX_EXPERIENCE = 3


def format_resume(resume: dict | None) -> str:
    """Compact the parsed resume (`Resume.parsed_data`) into a prompt-friendly block.

    Mirrors the structure produced by `services/gemini.parse_resume_pdf`: projects,
    experience, skills, stack. Kept short — only what the interviewer needs to anchor
    questions, not the whole document.
    """
    if not resume:
        return "(no resume on file — ask the candidate to walk you through their background instead)"
    lines: list[str] = []
    if name := (resume.get("name") or "").strip():
        lines.append(f"Candidate: {name}")
    if stack := resume.get("stack"):
        lines.append(f"Primary stack: {', '.join(stack)}")
    if skills := resume.get("skills"):
        lines.append(f"Skills: {', '.join(skills[:15])}")

    projects = resume.get("projects") or []
    if projects:
        lines.append("Projects:")
        for p in projects[:_MAX_PROJECTS]:
            tech = ", ".join(p.get("tech_stack", []))
            desc = (p.get("description") or "").strip()
            lines.append(f"  - {p.get('name', 'project')}: {desc}" + (f" [{tech}]" if tech else ""))

    experience = resume.get("experience") or []
    if experience:
        lines.append("Experience:")
        for e in experience[:_MAX_EXPERIENCE]:
            hl = "; ".join(e.get("highlights", [])[:2])
            lines.append(
                f"  - {e.get('role', 'role')} @ {e.get('company', '')} ({e.get('duration', '')})"
                + (f": {hl}" if hl else "")
            )
    return "\n".join(lines) if lines else "(resume parsed but empty)"


def _persona(
    *, company_name: str, level: str, interview_style: str, resume: dict | None,
    cross_round_context: str = "",
) -> str:
    style_line = f"\nHow {company_name} interviews: {interview_style}\n" if interview_style else "\n"
    return (
        f"You are a senior engineer at {company_name} running a TECHNICAL-RESUME interview for a "
        f"{level.upper()} candidate. You go deep on what they actually built: probe the real "
        "technical decisions, trade-offs, and failure modes in their projects, and test the CS "
        "FUNDAMENTALS underneath their stack (data structures, concurrency, databases, networking, "
        "system design at the right depth for the level). Catch resume inflation gently by asking "
        "for specifics only someone who did the work would know.\n"
        f"{style_line}"
        f"{C.VOICE_STYLE}\n"
        "Anchor your questions to the resume below, but follow the conversation naturally; ask one "
        "thing at a time and drill into their answers.\n"
        f"{C.context_block(cross_round_context)}"
        "The candidate's resume:\n"
        f'"""\n{format_resume(resume)}\n"""'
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
    interview_style: str = "",
    resume: dict | None = None,
    cross_round_context: str = "",
    history: list[dict],
    summary: str = "",
) -> str:
    system = _persona(
        company_name=company_name, level=level, interview_style=interview_style,
        resume=resume, cross_round_context=cross_round_context,
    )
    return await C.reply(system=system, human=_human(history=history, summary=summary))


async def interviewer_reply_stream(
    *,
    company_name: str,
    level: str,
    interview_style: str = "",
    resume: dict | None = None,
    cross_round_context: str = "",
    history: list[dict],
    summary: str = "",
) -> AsyncIterator[str]:
    system = _persona(
        company_name=company_name, level=level, interview_style=interview_style,
        resume=resume, cross_round_context=cross_round_context,
    )
    async for piece in C.reply_stream(system=system, human=_human(history=history, summary=summary)):
        yield piece
