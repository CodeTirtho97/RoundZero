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
    rounds: list[RoundConfig]


class CompanyOut(BaseModel):
    id: str
    name: str
    logo_url: str
    focus_areas: list[str]
    interview_style: str
    levels: dict[str, LevelConfig]


class CompanyListItem(BaseModel):
    id: str
    name: str
    logo_url: str
    focus_areas: list[str]
    available_levels: list[str]
