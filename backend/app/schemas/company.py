from pydantic import BaseModel


class RoundConfig(BaseModel):
    order: int
    type: str
    label: str
    duration_minutes: int
    difficulty: str
    focus: list[str]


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
    about: CompanyAbout | None = None
    levels: dict[str, LevelConfig]


class CompanyListItem(BaseModel):
    id: str
    name: str
    logo_url: str
    focus_areas: list[str]
    available_levels: list[str]
