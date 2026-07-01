# Pydantic schemas for the session scorecard.
from pydantic import BaseModel


class CriterionOut(BaseModel):
    name: str
    score: int  # 0-10
    comment: str


class TranscriptTurn(BaseModel):
    """One labelled turn of the round's conversation (the "receipts")."""

    speaker: str  # "candidate" | "interviewer"
    content: str


class CodeReceipt(BaseModel):
    """The candidate's submitted code for a coding round, plus any auto-test result."""

    language: str
    code: str
    passed: int | None = None
    total: int | None = None
    verdict: str | None = None


class OaCodingItem(BaseModel):
    """One coding problem from a multi-question OA, with its hidden-test outcome."""

    title: str
    difficulty: str | None = None
    language: str | None = None
    code: str = ""
    passed: int | None = None
    total: int | None = None
    verdict: str | None = None


class OaMcqItem(BaseModel):
    """One MCQ from an OA, with the candidate's pick vs. the answer key (revealed post-round)."""

    question: str
    options: list[str] = []
    selected_index: int | None = None
    correct_index: int | None = None
    correct: bool = False
    explanation: str | None = None
    category: str | None = None


class OaBreakdown(BaseModel):
    """Per-item results for a multi-question OA — coding problems + MCQs."""

    coding: list[OaCodingItem] = []
    mcq: list[OaMcqItem] = []


class RoundScoreOut(BaseModel):
    id: str
    type: str
    label: str
    status: str  # completed | skipped | pending | in_progress
    scored: bool
    overall: int | None = None  # 0-100
    verdict: str | None = None
    summary: str | None = None
    criteria: list[CriterionOut] = []
    strengths: list[str] = []
    improvements: list[str] = []
    ideal_answer: str | None = None  # "what a strong answer looked like"
    transcript: list[TranscriptTurn] = []  # receipts — the round's conversation
    code: CodeReceipt | None = None  # receipts — the round's code submission
    oa: OaBreakdown | None = None  # receipts — per-item results for a multi-question OA
    note: str | None = None  # shown for rounds without an agent score


class ScorecardOut(BaseModel):
    session_id: str
    company_name: str
    level: str
    status: str
    overall: int | None = None  # 0-100, averaged over scored rounds
    verdict: str | None = None
    completed_rounds: int
    total_rounds: int
    synthesis: str | None = None  # cross-round narrative debrief
    focus_areas: list[str] = []  # prioritised things to work on next
    rounds: list[RoundScoreOut]
