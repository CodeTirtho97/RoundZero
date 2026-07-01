"""Machine Coding agent — post-submission code review.

Machine coding has no live AI during the build (the candidate works uninterrupted for
90-120 min); the agent reviews the SUBMITTED code afterwards. Unlike DSA/OA there are no
Judge0 test results — the signal is the code itself: does it work, is it well-structured,
are the abstractions and extensibility right for the level?

Returns the same `RoundScore` shape the scoring agent produces, so the scorecard renders
it uniformly. Just a review-focused prompt over the structured-output machinery — runs on
the 70B model (offline, quality matters). See [[agents/scoring_agent]].
"""
from langchain_core.prompts import ChatPromptTemplate

from app.agents.scoring_agent import RoundScore, rubric_block
from app.config import settings
from app.llm.clients import get_groq_llm

_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are a rigorous, demanding {company} interviewer reviewing a {level} candidate's "
            "MACHINE CODING submission. There are no automated test results — judge the code on its "
            "own merits. Assess: correctness and completeness against the prompt; code structure, "
            "readability and naming; abstractions, modularity and OOP/design choices — REWARD a "
            "clean decomposition into multiple focused classes/modules over one monolithic blob, "
            "even within a single file; extensibility and handling of edge cases; and whether tests "
            "or a clear entry point are present. "
            "Be STRICT: cite specifics from the code — quote the relevant identifiers, methods, or "
            "lines as the receipt for each judgement — and never invent behaviour you can't see. "
            "Empty, trivial, non-compiling, or boilerplate-only submissions score LOW (no_hire); "
            "do not give credit the code hasn't earned. Calibrate strictly to the {level} bar — "
            "meeting it is ~hire (65-79), clearly exceeding it strong_hire (80+), partial work "
            "lean_hire (50-64), and below the bar or near-empty is no_hire (<50).",
        ),
        (
            "human",
            "Problem / prompt:\n{question}\n\n"
            "Candidate's submitted code and any context:\n{artifact}\n\n"
            "Score the submission against EXACTLY these criteria, in this order, using these exact "
            "names — do not add, rename, merge, or drop any:\n{rubric}\n\n"
            "Produce a structured code review. In `ideal_answer`, describe what a strong {level}-bar "
            "submission would have looked like — the key abstractions, structure, and edge-case "
            "handling — so the candidate sees exactly what was missing.",
        ),
    ]
)


async def review_submission(
    *,
    company: str,
    level: str,
    round_type: str,
    question: str,
    artifact: str,
) -> RoundScore:
    """Review a machine-coding submission and return a validated `RoundScore`.

    Signature mirrors `scoring_agent.score_round` so the scorecard loop can dispatch to
    either by round type. `round_type` is accepted for that uniformity (always
    'machine_coding' here).
    """
    llm = get_groq_llm(model=settings.GROQ_MODEL, temperature=0.2)  # 70B for quality
    chain = _PROMPT | llm.with_structured_output(RoundScore)
    return await chain.ainvoke(
        {
            "company": company,
            "level": level,
            "question": question or "(none)",
            "artifact": artifact or "(no code submitted)",
            "rubric": rubric_block(round_type),
        }
    )
