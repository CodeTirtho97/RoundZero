"""Per-round question plan — how many questions a round carries, at what difficulties, and
whether the interviewer drives them adaptively.

Phase 0 of the multi-question work: the CONTRACT the rest builds on. A round's plan follows the
COMPANY'S pattern for that level (companies.json), not a generic guess — OA/DSA counts are known
up front per company. Two things are encoded:

  - composition: a fixed COUNT of questions, each with a difficulty (an OA of [medium, hard], a
    DSA of [hard]). The count is concrete, not a range.
  - adaptive: whether a LIVE interviewer can stretch/adjust a question's difficulty and depth
    based on the candidate (DSA dug into on one problem, system design expanded/concised, the
    conversational rounds). OA is auto-graded and machine coding is an uninterrupted build, so
    neither is adaptive.

A company specifies a round's composition in companies.json with an explicit `questions` list of
difficulties (its length is the count); absent that, we fall back to a sensible fixed count per
round type at the round's own `difficulty`. SERVING these (multi-question sets) and driving the
live difficulty stretching is the next phase — see [[project_feature_roadmap]].
"""
from __future__ import annotations

_VALID_DIFFICULTIES = {"easy", "medium", "hard"}

# MCQ section categories (match data/mcq_topics.json categories).
_MCQ_CATEGORIES = {"cs_fundamentals", "output_prediction", "aptitude"}

# Fallback count per round type when a company doesn't author an explicit `questions` composition.
# A fixed count (the round's norm), overridden by the company's real pattern in companies.json.
ROUND_DEFAULT_COUNT: dict[str, int] = {
    "oa": 2,
    "dsa": 1,
    "machine_coding": 1,
    "system_design": 1,
    "technical_resume": 1,
    "behavioral": 1,
    "hiring_manager": 1,
    "hr": 1,
}

# Round types run by a live interviewer who can stretch/adjust difficulty mid-question. (OA is
# auto-graded; machine coding is an uninterrupted build — neither adapts live.)
ADAPTIVE_TYPES = {
    "dsa", "system_design", "technical_resume", "behavioral", "hiring_manager", "hr",
}


def resolve_question_plan(round_cfg: dict) -> dict:
    """Resolve a round's question plan from its company config. Returns
    ``{"count", "difficulties", "adaptive"}``.

    Company overrides on the round config (companies.json):
      - ``questions``: explicit list of per-question difficulties, e.g. ``["medium", "hard"]`` —
        its length is the count. The precise way to express a composition.
      - ``question_count``: a plain int, when every question sits at the round's own ``difficulty``.
      - ``adaptive``: bool, to force live-stretching on/off (else derived from the round type).
    """
    rtype = round_cfg.get("type")
    base_difficulty = round_cfg.get("difficulty", "medium")

    questions = round_cfg.get("questions")
    if isinstance(questions, list) and questions and all(
        isinstance(d, str) and d in _VALID_DIFFICULTIES for d in questions
    ):
        difficulties = list(questions)
    else:
        count = round_cfg.get("question_count")
        if isinstance(count, int) and not isinstance(count, bool) and count > 0:
            n = count
        else:
            n = ROUND_DEFAULT_COUNT.get(rtype, 1)
        difficulties = [base_difficulty] * n

    adaptive = round_cfg.get("adaptive")
    if not isinstance(adaptive, bool):
        adaptive = rtype in ADAPTIVE_TYPES

    return {
        "count": len(difficulties),
        "difficulties": difficulties,
        "adaptive": adaptive,
        "mcqs": _resolve_mcqs(round_cfg),
    }


# Base "what this round is" per type — short, company-agnostic mechanics. compose_what_to_expect
# layers THIS round's makeup, its focus, and a touch of the company's style on top, kept brief.
_ROUND_MECHANICS = {
    "oa": "Timed coding + MCQs, no interviewer — auto-graded when you finish.",
    "dsa": "Live coding with a voice interviewer watching your approach.",
    "system_design": "A spoken whiteboard design — sketch it and defend the trade-offs.",
    "machine_coding": "A timed hands-on build, reviewed afterwards.",
    "technical_resume": "A voice deep-dive on your projects plus CS fundamentals.",
    "behavioral": "A voice, STAR-style behavioural conversation.",
    "hiring_manager": "A voice chat with the hiring manager on fit, motivation, and impact.",
    "hr": "A voice chat on logistics, compensation, and culture fit.",
}


def compose_what_to_expect(
    company: dict,
    level: str,
    *,
    rtype: str,
    difficulty: str,
    round_order: int,
    question_plan: dict | None,
) -> str:
    """Build a SHORT, company-specific "what to expect" blurb: round mechanics + this round's
    makeup (e.g. 2 coding + 10 MCQs) + its focus + a one-line nod to the company's style. Null-safe."""
    parts: list[str] = [_ROUND_MECHANICS.get(rtype, "")]
    plan = question_plan or {}

    # This round's concrete makeup (OA's coding + MCQ mix).
    if rtype == "oa":
        bits: list[str] = []
        n = plan.get("count")
        if isinstance(n, int) and n:
            bits.append(f"{n} coding")
        mcqs = plan.get("mcqs")
        if isinstance(mcqs, dict) and mcqs.get("count"):
            cats = ", ".join(str(c).replace("_", " ") for c in (mcqs.get("categories") or []))
            bits.append(f"{mcqs['count']} MCQs" + (f" ({cats})" if cats else ""))
        if bits:
            parts.append(f"{' + '.join(bits)} at {difficulty}.")

    # Topic focus (top 3) + the first sentence of the company's style.
    rounds_cfg = company.get("levels", {}).get(level, {}).get("rounds", [])
    cfg = next((r for r in rounds_cfg if r.get("order") == round_order), None)
    focus = (cfg or {}).get("focus") or []
    if focus:
        parts.append(f"Focus: {', '.join(focus[:3])}.")
    style = (company.get("interview_style") or "").strip()
    if style:
        first = style.split(". ")[0].rstrip(".")
        if first:
            parts.append(f"{first}.")

    return " ".join(p for p in parts if p)


def _resolve_mcqs(round_cfg: dict) -> dict | None:
    """Resolve an OA round's MCQ section from its config, or None if it has none.

    Companies that run a mixed coding+MCQ OA (Goldman/Flipkart/Swiggy/Amazon) specify it as
    ``"mcqs": {"count": 10, "categories": ["cs_fundamentals", "aptitude"]}``. Returns
    ``{"count", "categories"}`` — categories filtered to the known set, defaulting to all.
    """
    mcqs = round_cfg.get("mcqs")
    if not isinstance(mcqs, dict):
        return None
    count = mcqs.get("count")
    if not (isinstance(count, int) and not isinstance(count, bool) and count > 0):
        return None
    cats = mcqs.get("categories")
    cats = [c for c in cats if c in _MCQ_CATEGORIES] if isinstance(cats, list) else []
    return {"count": count, "categories": cats or sorted(_MCQ_CATEGORIES)}
