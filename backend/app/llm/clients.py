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
    max_retries: int = 2,
    model: str | None = None,
) -> ChatGroq:
    """Build a ChatGroq instance.

    Args:
        temperature: sampling temperature. Low for deterministic agents, higher
            for the question generator where some variety is desirable.
        max_tokens: optional output cap. Leave None to use the model default.
        json_mode: when True, ask Groq to constrain output to a single JSON object
            (Groq's `response_format` json_object mode). Use for structured
            generation; the prompt must still instruct the model to emit JSON.
        max_retries: how many times the groq SDK retries transient failures. Keep
            this LOW for live/interactive paths so a rate-limit doesn't trigger long
            exponential backoff (which manifests as a stuck "Thinking…" in the UI).
        model: override the model id (defaults to settings.GROQ_MODEL). Live paths pass
            settings.GROQ_LIVE_MODEL — a faster model with a larger free-tier quota.
    """
    model_kwargs: dict = {}
    if json_mode:
        model_kwargs["response_format"] = {"type": "json_object"}

    return ChatGroq(
        model=model or settings.GROQ_MODEL,
        api_key=settings.GROQ_API_KEY,
        temperature=temperature,
        max_tokens=max_tokens,
        max_retries=max_retries,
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


def get_gemini_llm(*, temperature: float = 0.4, max_tokens: int | None = None):
    """Google Gemini chat model (LangChain). Used as a cross-provider fallback for the
    live path — a different provider/quota than Groq, so a Groq 429 can roll over to it."""
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(
        model=settings.GEMINI_MODEL,
        google_api_key=settings.GEMINI_API_KEY,
        temperature=temperature,
        max_output_tokens=max_tokens,
    )


def get_generation_llm(
    *,
    temperature: float = 0.4,
    json_mode: bool = False,
    model: str | None = None,
):
    """LLM for OFFLINE question-bank seeding and live question generation.

    Groq only. (A Gemini provider option used to exist for bulk seeding off a separate
    quota, but Gemini generation was unreliable, so generation is Groq-exclusive; the live
    CONVERSATION path keeps its own Gemini fallback in get_live_llm.)
    """
    return get_groq_llm(temperature=temperature, json_mode=json_mode, model=model)


def get_live_llm(
    *,
    temperature: float = 0.4,
    max_tokens: int | None = None,
    json_mode: bool = False,
):
    """Live-conversation LLM with a provider fallback chain (LangChain `.with_fallbacks`):

        Groq 8B (fast, big free quota)  →  Gemini Flash (different provider/quota)  →  Groq 70B

    so one provider's rate-limit never kills the conversation. `.ainvoke`/`.astream` on the
    returned runnable transparently fall through on error.
    """
    primary = get_groq_llm(
        model=settings.GROQ_LIVE_MODEL,
        temperature=temperature,
        max_tokens=max_tokens,
        json_mode=json_mode,
        max_retries=1,
    )

    fallbacks: list = []
    if settings.GEMINI_API_KEY:
        try:
            fallbacks.append(get_gemini_llm(temperature=temperature, max_tokens=max_tokens))
        except Exception:
            pass  # gemini optional — skip if its package/key isn't available
    # last resort: the 70B (separate model token pool from the 8B)
    fallbacks.append(
        get_groq_llm(
            model=settings.GROQ_MODEL,
            temperature=temperature,
            max_tokens=max_tokens,
            json_mode=json_mode,
            max_retries=1,
        )
    )

    return primary.with_fallbacks(fallbacks)
