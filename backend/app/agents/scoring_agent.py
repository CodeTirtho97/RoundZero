"""Scoring agent — per-round structured JSON scoring.

Uses LangChain structured output (`.with_structured_output`) so the model returns a
VALIDATED Pydantic object directly — no hand-parsing / regex JSON salvage. Prompts are
managed with a `ChatPromptTemplate`. Runs on the 70B model (offline, quality matters;
the live conversation uses the 8B — see [[project-groq-quota]]).

NOTE: this provides the scoring capability; wiring it into the round-completion flow
(assembling each round's artifact + persisting to the scores table) is a separate step.
"""
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel, Field

from app.config import settings
from app.llm.clients import get_groq_llm


class CriterionScore(BaseModel):
    name: str = Field(description="The evaluation criterion, e.g. 'Correctness' or 'Communication'.")
    score: int = Field(ge=0, le=10, description="Score for this criterion, 0-10.")
    comment: str = Field(description="One-sentence, evidence-based justification.")


class RoundScore(BaseModel):
    """Structured assessment of a single interview round."""

    overall: int = Field(ge=0, le=100, description="Overall round score, 0-100.")
    verdict: str = Field(description="One of: strong_hire, hire, lean_hire, no_hire.")
    summary: str = Field(description="2-3 sentence overall assessment of the candidate.")
    criteria: list[CriterionScore] = Field(default_factory=list, description="Per-criterion breakdown.")
    strengths: list[str] = Field(default_factory=list, description="What the candidate did well.")
    improvements: list[str] = Field(default_factory=list, description="Concrete areas to improve.")


_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are a rigorous, demanding {company} interviewer scoring a {level} candidate's "
            "{round_type} round. Be STRICT and evidence-bound:\n"
            "- Score ONLY what the candidate themselves said or did. In a transcript, that is the "
            "lines labelled 'Candidate'. NEVER credit the candidate for the interviewer's "
            "('Interviewer') greeting, questions, or hints.\n"
            "- Cite specific evidence for every judgement; never invent facts, claims, or answers "
            "the candidate did not actually give.\n"
            "- Reward only substance. A greeting, filler, or vague non-answers earn little or no "
            "credit. If the candidate barely engaged or gave thin/empty answers, score LOW "
            "(typically no_hire) — do not be generous to fill the rubric.\n"
            "- Calibrate strictly to the {level} bar: meeting it is ~hire (65-79); clearly "
            "exceeding it is strong_hire (80+); partial or shallow is lean_hire (50-64); below the "
            "bar or little evidence is no_hire (<50). When evidence is thin, default downward.",
        ),
        (
            "human",
            "Round type: {round_type}\n"
            "Problem / prompt:\n{question}\n\n"
            "Candidate's work and/or conversation transcript:\n{artifact}\n\n"
            "Produce a structured assessment, scoring only the candidate's own contributions.",
        ),
    ]
)


async def score_round(
    *,
    company: str,
    level: str,
    round_type: str,
    question: str,
    artifact: str,
) -> RoundScore:
    """Score one round and return a validated `RoundScore`.

    `artifact` is whatever evidence the round produced — a code submission + test
    results, a whiteboard description, or a conversation transcript.
    """
    llm = get_groq_llm(model=settings.GROQ_MODEL, temperature=0.2)  # 70B for quality
    chain = _PROMPT | llm.with_structured_output(RoundScore)
    return await chain.ainvoke(
        {
            "company": company,
            "level": level,
            "round_type": round_type,
            "question": question or "(none)",
            "artifact": artifact or "(no work captured)",
        }
    )
