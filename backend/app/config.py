import json
from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    # Environment — "development" (relaxed) or "production" (strict). Drives the
    # exam-mode gate, rate-limit enforcement, etc. via the properties below.
    ENVIRONMENT: str = "development"

    # LLM
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "llama-3.3-70b-versatile"  # reasoning model for offline agents (gen, scoring)
    # Live conversation (DSA interviewer) uses a faster, higher-free-tier-quota model so it
    # stays responsive and doesn't exhaust the 70B daily token budget. Override via env.
    # Was llama-3.1-8b-instant (Groq deprecated it; decommission 2026-08-16). Replaced with
    # Llama 4 Scout — a plain (non-reasoning) MoE instruct model, so latency stays low for voice.
    GROQ_LIVE_MODEL: str = "meta-llama/llama-4-scout-17b-16e-instruct"
    GENERATION_TEMPERATURE: float = 0.7  # question generator — some variety, still grounded
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"  # used for vision (resume parsing, whiteboard)

    # Code execution
    # judge0-ce.p.rapidapi.com = RapidAPI per-use (set JUDGE0_API_KEY) — billable,
    #   ~$0.0017/submission. With a key set we submit synchronously (?wait=true) so a
    #   validation costs ONE request, not create + many polls.
    # ce.judge0.com = free public instance (leave JUDGE0_API_KEY empty) — unreliable.
    JUDGE0_URL: str = "https://judge0-ce.p.rapidapi.com"
    JUDGE0_API_KEY: str = ""  # set to your RapidAPI key; empty = free public ce.judge0.com
    JUDGE0_TIMEOUT: float = 30.0  # seconds — HTTP timeout per Judge0 call
    JUDGE0_MAX_CONCURRENCY: int = 4  # cap concurrent submissions (public instance is shared)
    JUDGE0_CPU_TIME_LIMIT: float = 5.0  # seconds — per-submission CPU budget
    # Cost guard: live (per-round) generation of a CODING question validates its
    # solution via the code runner, so on a billable runner (JUDGE0_API_KEY set) each
    # coding round start costs ~8 submissions. We REFUSE live coding generation on a
    # billable runner unless this is explicitly True — those rounds serve from the
    # seeded bank instead. Prompt-only rounds and the seed script are unaffected.
    ALLOW_BILLABLE_LIVE_GEN: bool = False

    # Question generator
    QUESTION_GEN_MAX_ATTEMPTS: int = 3  # regen tries before a (company, focus) slot is skipped
    QUESTION_GEN_MIN_TEST_CASES: int = 5  # minimum validated test cases per question

    # Rounds
    # True = generate a fresh question live at round start (unpredictable), falling
    # back to the seeded bank on failure/quota. False = bank-first (fast/free),
    # live only when the bank is empty.
    ROUND_PREFER_LIVE: bool = True
    # "exam mode": fraction of a round's time before it can be finished, when strict
    # (production). Relaxed to 0 in development — see `submit_gate_fraction` below.
    ROUND_MIN_SUBMIT_FRACTION_PROD: float = 0.2

    # Rate limits (per user, rolling windows) — keep the free-tier budget sustainable
    RATE_LOOPS_PER_WEEK: int = 2        # full interview loops (session creations) / 7 days
    RATE_ROUNDS_PER_DAY: int = 3        # round starts / 24h
    RATE_VOICE_TURNS_PER_HOUR: int = 60  # voice turns (DSA WS user messages) / 1h

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@postgres:5432/roundzero"
    REDIS_URL: str = "redis://redis:6379"
    # Run `alembic upgrade head` on backend startup, so a schema change never strands the app
    # on a missing column. Set False to manage migrations manually (e.g. multi-replica prod).
    RUN_MIGRATIONS_ON_STARTUP: bool = True

    # Auth
    JWT_SECRET_KEY: str = "change-this-to-a-long-random-secret"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 10080  # 7 days

    # App
    # NoDecode: skip pydantic-settings' automatic json.loads so the validator below
    # can accept a JSON array, a comma-separated list, OR a single bare origin from
    # an env var — a plain "https://app.vercel.app" must not crash startup.
    ALLOWED_ORIGINS: Annotated[list[str], NoDecode] = ["http://localhost:5173"]
    MAX_CONCURRENT_AGENTS: int = 10
    SENTRY_DSN: str = ""

    # LangSmith tracing
    LANGCHAIN_TRACING_V2: bool = False
    LANGCHAIN_API_KEY: str = ""
    LANGCHAIN_PROJECT: str = "roundzero"

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _parse_allowed_origins(cls, v):
        """Accept ["a","b"] (JSON), "a,b" (comma-separated), or a single bare origin."""
        if isinstance(v, str):
            s = v.strip()
            if not s:
                return []
            if s.startswith("["):
                return json.loads(s)
            return [o.strip() for o in s.split(",") if o.strip()]
        return v

    # ── environment-derived behaviour (strict in prod, relaxed in dev) ──────────
    @property
    def is_prod(self) -> bool:
        return self.ENVIRONMENT.lower() in ("production", "prod")

    @property
    def submit_gate_fraction(self) -> float:
        """20% finish-gate in production; disabled in development for easy testing."""
        return self.ROUND_MIN_SUBMIT_FRACTION_PROD if self.is_prod else 0.0

    @property
    def enforce_rate_limits(self) -> bool:
        """Per-user rate limits enforced in production; off in development."""
        return self.is_prod


settings = Settings()
