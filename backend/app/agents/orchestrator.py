"""Orchestrator — cross-round context.

After each round finishes, condense what's happened so far in the loop into a short
brief the DOWNSTREAM interviewers can use, so the simulated loop feels connected: later
rounds can reference earlier ones, avoid re-asking, and probe gaps an earlier interviewer
flagged. The brief is stored on the Redis session-state blob (no DB column) and threaded
into each voice agent's persona.

Best-effort and bounded — a failure here must never block round completion. Runs on the
live LLM (fast, with provider fallback). See [[agents/conversational]].
"""
from app.agents import conversational as C
from app.llm.clients import get_live_llm

CONTEXT_MAX_WORDS = 110
_MAX_EVIDENCE_CHARS = 1500  # per-round, keep the prompt within the Groq token budget


def round_evidence(*, label: str, round_type: str, transcript: list | None, code_submission: dict | None) -> str:
    """Compact one finished round into a short evidence string for the orchestrator."""
    parts: list[str] = [f"[{label} — {round_type}]"]
    cs = code_submission or {}
    if cs.get("code"):
        parts.append(f"Submitted {cs.get('language', '')} code ({len(cs['code'])} chars).")
    if cs.get("whiteboard_description"):
        parts.append(f"Whiteboard: {cs['whiteboard_description']}")
    hist = transcript or []
    convo = " ".join(
        f"{m.get('role')}: {m.get('content')}" for m in hist if m.get("content")
    )
    if convo:
        parts.append(f"Conversation: {convo}")
    return "\n".join(parts)[:_MAX_EVIDENCE_CHARS]


async def build_cross_round_context(
    *,
    company: str,
    level: str,
    rounds_evidence: list[str],
) -> str:
    """Summarise the loop so far into a brief for the next interviewer.

    `rounds_evidence` is the output of `round_evidence` for each completed round, in order.
    Returns a concise brief (<=110 words) or "" if there's nothing yet.
    """
    evidence = "\n\n".join(e for e in rounds_evidence if e.strip())
    if not evidence:
        return ""
    llm = get_live_llm(temperature=0.3, max_tokens=300)
    human = (
        f"This is a simulated {company} interview loop for a {level.upper()} candidate. Here is what "
        f"has happened in the completed rounds so far:\n\n{evidence}\n\n"
        "Write a SHORT brief (<=110 words) for the NEXT interviewer in the loop: how the candidate "
        "has performed so far, recurring strengths or weaknesses, and 1-2 specific things worth "
        "probing or following up on in later rounds. Plain prose, no preamble, no headings."
    )
    resp = await llm.ainvoke(
        [
            ("system", "You coordinate a multi-round interview loop, briefing each interviewer on the ones before."),
            ("human", human),
        ]
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    return C.truncate_words(content.strip(), CONTEXT_MAX_WORDS)
