# Pydantic schemas for the session scorecard.
from pydantic import BaseModel


class CriterionOut(BaseModel):
    name: str
    score: int  # 0-10
    comment: str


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
    rounds: list[RoundScoreOut]
