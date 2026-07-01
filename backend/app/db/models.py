import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSON, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    first_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    last_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # profile defaults (pre-fill Setup; optional)
    default_level: Mapped[str | None] = mapped_column(String(10), nullable=True)
    preferred_language: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_companies: Mapped[list | None] = mapped_column(JSON, nullable=True)
    default_resume_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("resumes.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class Resume(Base):
    __tablename__ = "resumes"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    parsed_data: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class InterviewSession(Base):
    __tablename__ = "interview_sessions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    resume_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("resumes.id", ondelete="SET NULL"), nullable=True
    )
    company_id: Mapped[str] = mapped_column(String(50), nullable=False)
    level: Mapped[str] = mapped_column(String(10), nullable=False)  # sde1 / sde2 / sde3
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending", index=True)
    total_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    # cached cross-round debrief: {narrative, focus_areas, sig} — recomputed when `sig`
    # (the set of scored rounds) changes. See scores.get_scorecard / scoring_agent.synthesize_session.
    summary: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Round(Base):
    __tablename__ = "rounds"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("interview_sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    round_order: Mapped[int] = mapped_column(Integer, nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # oa / dsa / system_design / machine_coding / technical_resume / behavioral / hiring_manager / hr
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    # assigned coding question (dsa/oa); null for conversational rounds
    question_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("question_bank.id", ondelete="SET NULL"), nullable=True
    )
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    difficulty: Mapped[str] = mapped_column(String(10), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_score: Mapped[float] = mapped_column(Float, nullable=False, default=10.0)
    # on-demand "I'm stuck" hints the candidate took (live coding) — factored into scoring
    hints_used: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    feedback: Mapped[dict | None] = mapped_column(JSON, nullable=True)            # structured agent feedback
    conversation_history: Mapped[list | None] = mapped_column(JSON, nullable=True) # persisted at round end
    code_submission: Mapped[dict | None] = mapped_column(JSON, nullable=True)      # DSA: {language, code, results}
    # question plan for this round: {count, difficulties, adaptive, mcqs} — resolved from the
    # round-type defaults + company overrides at session creation. See data/round_spec.py.
    question_plan: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # OA only: the ordered item set served in a HackerRank-style multi-question OA —
    # [{kind: "coding"|"mcq", question_id}]. Assembled at round start from the plan. Null elsewhere.
    oa_items: Mapped[list | None] = mapped_column(JSON, nullable=True)


class QuestionBank(Base):
    __tablename__ = "question_bank"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id: Mapped[str | None] = mapped_column(String(50), nullable=True, index=True)  # null = generic
    type: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    difficulty: Mapped[str] = mapped_column(String(10), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # ── execution payload (populated by the question generator, used by OA/DSA rounds) ──
    constraints: Mapped[str | None] = mapped_column(Text, nullable=True)
    examples: Mapped[list | None] = mapped_column(JSON, nullable=True)         # [{input, output, explanation}]
    starter_code: Mapped[dict | None] = mapped_column(JSON, nullable=True)     # {language: stub}
    reference_solution: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # {language, code}
    test_cases: Mapped[list | None] = mapped_column(JSON, nullable=True)       # [{stdin, expected_output}]
    # MCQ payload (type == "mcq"): {options: [...], correct_index, explanation, category}.
    # Null for every non-MCQ question. See agents/question_generator.generate_mcq_question.
    mcq: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    validated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
