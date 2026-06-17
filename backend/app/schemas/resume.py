import uuid

from pydantic import BaseModel


class ResumeProject(BaseModel):
    name: str = ""
    description: str = ""
    tech_stack: list[str] = []
    highlights: list[str] = []


class ResumeExperience(BaseModel):
    company: str = ""
    role: str = ""
    duration: str = ""
    highlights: list[str] = []


class ResumeEducation(BaseModel):
    institution: str = ""
    degree: str = ""
    year: str = ""


class ParsedResume(BaseModel):
    name: str = ""
    email: str = ""
    projects: list[ResumeProject] = []
    skills: list[str] = []
    experience: list[ResumeExperience] = []
    education: list[ResumeEducation] = []
    stack: list[str] = []


class ResumeUploadResponse(BaseModel):
    resume_id: uuid.UUID
    parsed_summary: ParsedResume
