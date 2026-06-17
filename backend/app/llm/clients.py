# Groq client setup.
#
# Gemini (vision) lives in services/gemini.py — it uses the google-genai SDK directly.
# This module is the single source for the Groq reasoning LLM used by every text agent
# (question generator, DSA, behavioral, scoring, ...). Centralising it keeps model
# selection and tracing config in one place.
from functools import lru_cache

from langchain_groq import ChatGroq

from app.config import settings


def get_groq_llm(
    *,
    temperature: float = 0.4,
    max_tokens: int | None = None,
    json_mode: bool = False,
) -> ChatGroq:
    """Build a ChatGroq instance.

    Args:
        temperature: sampling temperature. Low for deterministic agents, higher
            for the question generator where some variety is desirable.
        max_tokens: optional output cap. Leave None to use the model default.
        json_mode: when True, ask Groq to constrain output to a single JSON object
            (Groq's `response_format` json_object mode). Use for structured
            generation; the prompt must still instruct the model to emit JSON.
    """
    model_kwargs: dict = {}
    if json_mode:
        model_kwargs["response_format"] = {"type": "json_object"}

    return ChatGroq(
        model=settings.GROQ_MODEL,
        api_key=settings.GROQ_API_KEY,
        temperature=temperature,
        max_tokens=max_tokens,
        model_kwargs=model_kwargs,
    )


@lru_cache(maxsize=4)
def _cached_llm(temperature: float, json_mode: bool) -> ChatGroq:
    return get_groq_llm(temperature=temperature, json_mode=json_mode)


def get_shared_groq_llm(*, temperature: float = 0.4, json_mode: bool = False) -> ChatGroq:
    """Return a process-shared ChatGroq for hot paths that reuse the same config.

    ChatGroq is stateless per-invocation, so a single instance is safe to share
    across requests and avoids re-reading settings on every call.
    """
    return _cached_llm(temperature, json_mode)
