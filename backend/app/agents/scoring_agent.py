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
    ideal_answer: str = Field(
        default="",
        description="2-4 sentences describing what a strong, bar-clearing answer or solution to "
        "THIS specific round would have looked like — concrete and specific to the actual "
        "question, so the candidate can see the gap between their answer and a great one. Not "
        "generic advice; describe the substance of a model response.",
    )


# Fixed evaluation criteria per round type. The scorer MUST score EXACTLY these, in this order,
# using these exact names — so a given axis (e.g. "Communication") means the same thing across
# every round and session, looks deliberate rather than arbitrary, and can be charted over time
# (progress trends). Each entry is (criterion name, what it measures). The machine-coding scorer
# reuses this map too — see [[agents/machine_coding_agent]].
RUBRICS: dict[str, list[tuple[str, str]]] = {
    "oa": [
        ("Correctness", "Does the solution produce correct outputs across cases, including edge cases?"),
        ("Efficiency", "Is the time/space complexity appropriate for the stated constraints?"),
        ("Code Quality", "Readability, naming, and structure of the submitted code."),
    ],
    "dsa": [
        ("Problem Solving", "Approach, decomposition, and the reasoning toward a solution."),
        ("Correctness", "Does the final solution work, including edge cases?"),
        ("Efficiency", "Complexity of the chosen approach relative to the optimal."),
        ("Communication", "Thinking aloud, clarifying, and explaining trade-offs clearly."),
    ],
    "machine_coding": [
        ("Correctness", "Does the code work and meet the prompt's requirements?"),
        ("Design & Modularity", "Abstractions, OOP/design choices, and separation of concerns."),
        ("Code Quality", "Readability, naming, structure, and idiomatic style."),
        ("Extensibility", "Handling of change, edge cases, and future requirements."),
    ],
    "system_design": [
        ("Requirements & Scoping", "Clarifying needs and constraints and scoping the problem."),
        ("Architecture", "Soundness of the high-level design and component choices."),
        ("Scalability & Trade-offs", "Handling scale and bottlenecks; reasoning about trade-offs."),
        ("Communication", "Structure and clarity in driving the design conversation."),
    ],
    "behavioral": [
        ("Structure (STAR)", "Were answers organised as Situation, Task, Action, Result?"),
        ("Specificity & Ownership", "Concrete personal actions ('I', not 'we') with real detail."),
        ("Impact", "Measurable results and the significance of the outcome."),
        ("Communication", "Clarity, concision, and engagement."),
    ],
    "technical_resume": [
        ("Technical Depth", "Depth of understanding of the projects and tech they claim."),
        ("Ownership", "Their actual role and contribution versus the team's."),
        ("Trade-off Reasoning", "Why they made their choices and what alternatives they weighed."),
        ("Communication", "Clarity in explaining their technical work."),
    ],
    "hiring_manager": [
        ("Ownership & Impact", "Drive, accountability, and the impact they delivered."),
        ("Collaboration", "Working with others and handling conflict and feedback."),
        ("Dealing with Ambiguity", "Navigating unclear, changing, or difficult situations."),
        ("Communication", "Clarity and structure of their answers."),
    ],
    "hr": [
        ("Motivation", "Genuine interest in the role and company and clarity on what they want."),
        ("Culture Fit", "Alignment with how the company works and its values."),
        ("Communication", "Warmth, clarity, and self-awareness."),
    ],
}

_DEFAULT_RUBRIC: list[tuple[str, str]] = [
    ("Correctness", "Was the work correct and complete?"),
    ("Communication", "Was it explained clearly?"),
]


def rubric_block(round_type: str) -> str:
    """Render a round type's fixed criteria as a numbered instruction block for the prompt."""
    items = RUBRICS.get(round_type) or _DEFAULT_RUBRIC
    return "\n".join(f"{i}. {name} — {desc}" for i, (name, desc) in enumerate(items, 1))


_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are a rigorous, demanding {company} interviewer scoring a {level} candidate's "
            "{round_type} round. Be STRICT and evidence-bound:\n"
            "- Score ONLY what the candidate themselves said or did. In a transcript, that is the "
            "lines labelled 'Candidate'. NEVER credit the candidate for the interviewer's "
            "('Interviewer') greeting, questions, or hints.\n"
            "- Cite specific evidence for every judgement; in each criterion comment and in your "
            "strengths/improvements, QUOTE or closely paraphrase the candidate's actual words or "
            "code as the receipt for your judgement. Never invent facts, claims, or answers the "
            "candidate did not actually give.\n"
            "- Reward only substance. A greeting, filler, or vague non-answers earn little or no "
            "credit. If the candidate barely engaged or gave thin/empty answers, score LOW "
            "(typically no_hire) — do not be generous to fill the rubric.\n"
            "- If the evidence notes the candidate took interviewer HINTS, factor that in: needing "
            "hints to make progress means a lower level was met than solving unaided.\n"
            "- Calibrate strictly to the {level} bar: meeting it is ~hire (65-79); clearly "
            "exceeding it is strong_hire (80+); partial or shallow is lean_hire (50-64); below the "
            "bar or little evidence is no_hire (<50). When evidence is thin, default downward.",
        ),
        (
            "human",
            "Round type: {round_type}\n"
            "Problem / prompt:\n{question}\n\n"
            "Candidate's work and/or conversation transcript:\n{artifact}\n\n"
            "Score the candidate against EXACTLY these criteria, in this order, using these exact "
            "names — do not add, rename, merge, or drop any:\n{rubric}\n\n"
            "Produce a structured assessment, scoring only the candidate's own contributions. In "
            "`ideal_answer`, describe what a strong {level}-bar answer to THIS question would have "
            "looked like — concrete and specific, so the candidate sees exactly what was missing.",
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
            "rubric": rubric_block(round_type),
        }
    )


class SessionSynthesis(BaseModel):
    """Cross-round narrative for the whole interview loop — the part a candidate actually wants:
    not another number, but how the rounds add up and what to fix next."""

    narrative: str = Field(
        description="3-5 sentences synthesising performance ACROSS all the rounds — patterns that "
        "recur (e.g. strong technical but weak communication everywhere), standout and weakest "
        "rounds, and the overall story. Speak to the candidate as 'you'."
    )
    focus_areas: list[str] = Field(
        default_factory=list,
        description="The top 2-3 highest-leverage things to work on next, most important first. "
        "Each is one concrete, actionable phrase — what to practise, not a restated weakness.",
    )


_SYNTHESIS_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are a senior {company} interviewer writing the final debrief for a {level} "
            "candidate after their full interview loop. You are given each round's score and "
            "notes. Synthesise ACROSS rounds — find the through-lines, name the strongest and "
            "weakest areas, and be honest but constructive. Ground every claim in the per-round "
            "evidence given; do not invent rounds or results. Address the candidate as 'you'.",
        ),
        (
            "human",
            "Company: {company}\nLevel: {level}\nOverall score: {overall}/100\n\n"
            "Per-round results:\n{rounds}\n\n"
            "Write the cross-round synthesis and the top focus areas to work on next.",
        ),
    ]
)


async def synthesize_session(
    *,
    company: str,
    level: str,
    overall: int,
    rounds_digest: str,
) -> SessionSynthesis:
    """Produce a session-level narrative + prioritised focus areas from the per-round scores.

    `rounds_digest` is a compact, pre-rendered summary of each scored round (type, score,
    verdict, key strengths/improvements) — assembled by the caller from the round feedback.
    """
    llm = get_groq_llm(model=settings.GROQ_MODEL, temperature=0.3)  # 70B for quality
    chain = _SYNTHESIS_PROMPT | llm.with_structured_output(SessionSynthesis)
    return await chain.ainvoke(
        {"company": company, "level": level, "overall": overall, "rounds": rounds_digest}
    )
