from pydantic import BaseModel, model_validator

from app.data.round_spec import resolve_question_plan


class McqSection(BaseModel):
    count: int               # how many MCQs the OA carries
    categories: list[str]    # cs_fundamentals | output_prediction | aptitude


class QuestionPlan(BaseModel):
    count: int               # how many (coding) questions this round carries
    difficulties: list[str]  # per-question difficulty, e.g. ["medium", "hard"]
    adaptive: bool           # whether a live interviewer stretches/adjusts difficulty mid-round
    mcqs: McqSection | None = None  # OA MCQ section, when the company runs a mixed coding+MCQ OA


class RoundConfig(BaseModel):
    order: int
    type: str
    label: str
    duration_minutes: int
    difficulty: str
    focus: list[str]
    question_plan: QuestionPlan

    @model_validator(mode="before")
    @classmethod
    def _attach_question_plan(cls, data):
        # Resolve the plan from the raw round dict (type defaults + any company override) so the
        # company-detail API always carries it, even though companies.json need not specify it.
        if isinstance(data, dict) and not data.get("question_plan"):
            data = {**data, "question_plan": resolve_question_plan(data)}
        return data


class LevelConfig(BaseModel):
    title: str
    ctc_inr: str | None = None  # India total comp (shown first)
    ctc_usd: str | None = None  # US total comp (secondary; null for India-only companies)
    expectations: str | None = None
    rounds: list[RoundConfig]


class CompanyAbout(BaseModel):
    founded: str
    hq: str
    employees: str
    domain: str


class CompanyOut(BaseModel):
    id: str
    name: str
    logo_url: str
    focus_areas: list[str]
    interview_style: str
    values: list[str] = []  # company principles the behavioral rounds probe against
    about: CompanyAbout | None = None
    levels: dict[str, LevelConfig]


class CompanyListItem(BaseModel):
    id: str
    name: str
    logo_url: str
    focus_areas: list[str]
    available_levels: list[str]
