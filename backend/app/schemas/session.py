import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class SessionCreateRequest(BaseModel):
    company_id: str
    level: str           # sde1 / sde2 / sde3
    resume_id: uuid.UUID | None = None


class RoundOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    round_order: int
    type: str            # dsa / system_design / lld / behavioral
    label: str
    duration_minutes: int
    difficulty: str
    status: str
    score: float | None = None
    max_score: float
    question_plan: dict | None = None  # {count, difficulties, adaptive, mcqs}
    what_to_expect: str | None = None  # company-specific briefing blurb (composed at build time)
    started_at: datetime | None = None
    completed_at: datetime | None = None


class SessionOut(BaseModel):
    id: uuid.UUID
    company_id: str
    company_name: str    # resolved from companies.json
    company_logo: str    # resolved from companies.json
    level: str
    status: str
    total_score: float | None = None
    rounds: list[RoundOut]
    created_at: datetime
    completed_at: datetime | None = None


class SessionListItem(BaseModel):
    id: uuid.UUID
    company_id: str
    company_name: str
    company_logo: str
    level: str
    status: str
    total_score: float | None = None
    total_rounds: int
    completed_rounds: int
    next_round_type: str | None = None
    next_round_label: str | None = None
    created_at: datetime
    completed_at: datetime | None = None


class RoundReadiness(BaseModel):
    """Average performance on one round type across all of a user's completed rounds."""

    type: str            # dsa / system_design / behavioral / ...
    avg: float           # mean score normalised to 0-100
    count: int           # how many completed rounds of this type back the average


class CriterionTrend(BaseModel):
    """Average performance on one scoring CRITERION (e.g. Communication, Correctness) across all
    of a user's scored rounds — the fixed rubric names make this comparable across round types."""

    name: str
    avg: float           # mean criterion score, normalised to 0-100
    count: int           # how many scored rounds contributed this criterion
    delta: float         # recent-half avg minus earlier-half avg (signed, 0-100); 0 if too few


class DashboardStats(BaseModel):
    # readiness sorted strongest-first; criteria sorted strongest-first too (tail = focus area).
    readiness: list[RoundReadiness]
    criteria: list[CriterionTrend] = []
