from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    # LLM
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "llama-3.3-70b-versatile"  # reasoning model for all text agents
    GENERATION_TEMPERATURE: float = 0.7  # question generator — some variety, still grounded
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"  # used for vision (resume parsing, whiteboard)

    # Code execution
    # ce.judge0.com = free public instance (no key needed)
    # judge0-ce.p.rapidapi.com = RapidAPI (set JUDGE0_API_KEY)
    JUDGE0_URL: str = "https://ce.judge0.com"
    JUDGE0_API_KEY: str = ""  # leave empty for ce.judge0.com
    JUDGE0_TIMEOUT: float = 30.0  # seconds — HTTP timeout per Judge0 call
    JUDGE0_MAX_CONCURRENCY: int = 4  # cap concurrent submissions (public instance is shared)
    JUDGE0_CPU_TIME_LIMIT: float = 5.0  # seconds — per-submission CPU budget

    # Question generator
    QUESTION_GEN_MAX_ATTEMPTS: int = 3  # regen tries before a (company, focus) slot is skipped
    QUESTION_GEN_MIN_TEST_CASES: int = 5  # minimum validated test cases per question

    # Rounds
    # True = generate a fresh question live at round start (unpredictable), falling
    # back to the seeded bank on failure/quota. False = bank-first (fast/free),
    # live only when the bank is empty.
    ROUND_PREFER_LIVE: bool = True

    # Rate limits (per user, rolling windows) — keep the free-tier budget sustainable
    RATE_LOOPS_PER_WEEK: int = 2        # full interview loops (session creations) / 7 days
    RATE_ROUNDS_PER_DAY: int = 3        # round starts / 24h
    RATE_VOICE_TURNS_PER_HOUR: int = 60  # voice turns (DSA WS user messages) / 1h

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@postgres:5432/roundzero"
    REDIS_URL: str = "redis://redis:6379"

    # Auth
    JWT_SECRET_KEY: str = "change-this-to-a-long-random-secret"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 10080  # 7 days

    # App
    ALLOWED_ORIGINS: list[str] = ["http://localhost:5173"]
    MAX_CONCURRENT_AGENTS: int = 10
    SENTRY_DSN: str = ""

    # LangSmith tracing
    LANGCHAIN_TRACING_V2: bool = False
    LANGCHAIN_API_KEY: str = ""
    LANGCHAIN_PROJECT: str = "roundzero"


settings = Settings()
