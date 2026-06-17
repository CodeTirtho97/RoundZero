import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class TimerState(BaseModel):
    """Server-derived timer snapshot. The client displays this; it never owns it."""

    duration_seconds: int
    remaining_seconds: int
    deadline: float          # epoch seconds (server clock)
    expired: bool


class QuestionView(BaseModel):
    """Candidate-safe view of an assigned question.

    Deliberately omits `reference_solution` and `test_cases` — those are secret
    (test cases are used to grade the submission). `examples` are meant to be
    shown, so they stay. `hints` are revealed progressively by the agent, not
    handed over up front.
    """

    id: uuid.UUID
    type: str
    difficulty: str
    title: str
    description: str
    constraints: str | None = None
    examples: list[dict] | None = None
    starter_code: dict | None = None
    tags: list[str] = []


class RoundStateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    session_id: uuid.UUID
    round_order: int
    type: str
    label: str
    duration_minutes: int
    difficulty: str
    status: str
    score: float | None = None
    max_score: float
    started_at: datetime | None = None
    completed_at: datetime | None = None
    timer: TimerState | None = None
    question: QuestionView | None = None


class CompleteRoundRequest(BaseModel):
    # Optional final submission snapshot (e.g. OA: {language, code, results}).
    # The dedicated submit endpoint (Task 3) is the normal path; this lets a
    # client attach a final snapshot at completion time.
    code_submission: dict | None = None


# ── OA code execution (Task 3) ────────────────────────────────────────────────


class RunRequest(BaseModel):
    language: str
    code: str
    stdin: str | None = None  # None => run against the question's visible examples


class RunResponse(BaseModel):
    mode: str               # "examples" | "stdin"
    runs: list[dict]        # per-run results (safe — examples are public)


class SubmitRequest(BaseModel):
    language: str
    code: str


class SubmitResponse(BaseModel):
    status: str             # round status after submission (oa auto-completes)
    score: float
    max_score: float
    total: int
    passed: int
    verdict: str            # accepted | partial | wrong_answer | compile_error
    cases: list[dict]       # per-case index/passed/status/time — no hidden I/O
    compile_output: str | None = None
