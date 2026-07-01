import json
from functools import lru_cache
from pathlib import Path

_DATA_DIR = Path(__file__).parent


@lru_cache(maxsize=1)
def load_companies() -> dict:
    return json.loads((_DATA_DIR / "companies.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_patterns() -> list[dict]:
    data = json.loads((_DATA_DIR / "question_patterns.json").read_text(encoding="utf-8"))
    return data["patterns"]


@lru_cache(maxsize=1)
def _alias_index() -> dict[str, dict]:
    """Map every alias (and pattern id) to its pattern, lowercased."""
    index: dict[str, dict] = {}
    for pattern in load_patterns():
        index[pattern["id"].lower()] = pattern
        for alias in pattern.get("aliases", []):
            index[alias.lower()] = pattern
    return index


def resolve_pattern(focus: str) -> dict:
    """Map a round `focus` string to its pattern, falling back to the generic one.

    Matching is forgiving: exact alias first, then substring containment in
    either direction, so unseen focus phrasings still land on a sensible pattern.
    """
    index = _alias_index()
    key = focus.strip().lower()
    if key in index:
        return index[key]
    for alias, pattern in index.items():
        if alias in key or key in alias:
            return pattern
    return index["practical"]


@lru_cache(maxsize=1)
def load_competencies() -> list[dict]:
    data = json.loads((_DATA_DIR / "behavioral_competencies.json").read_text(encoding="utf-8"))
    return data["competencies"]


@lru_cache(maxsize=1)
def _competency_alias_index() -> dict[str, dict]:
    """Map every behavioral-competency alias (and id) to its competency, lowercased."""
    index: dict[str, dict] = {}
    for comp in load_competencies():
        index[comp["id"].lower()] = comp
        for alias in comp.get("aliases", []):
            index[alias.lower()] = comp
    return index


def resolve_competency(focus: str) -> dict:
    """Collapse a behavioral round `focus` onto a canonical competency.

    Companies phrase the same competency many ways ('cross-team impact', 'org-wide
    influence', 'working across teams', ...). Matching is forgiving like resolve_pattern:
    exact alias first, then substring either direction. An unmatched focus becomes its OWN
    competency (id/label derived from the raw string) instead of being mis-bucketed.
    """
    index = _competency_alias_index()
    key = focus.strip().lower()
    if key in index:
        return index[key]
    for alias, comp in index.items():
        if alias in key or key in alias:
            return comp
    return {"id": key or "general", "label": focus.strip().title() or "General"}


@lru_cache(maxsize=1)
def _sd_synonym_index() -> dict[str, str]:
    """Map each system-design alias (lowercased) to its canonical focus string."""
    data = json.loads((_DATA_DIR / "system_design_synonyms.json").read_text(encoding="utf-8"))
    index: dict[str, str] = {}
    for group in data["synonyms"]:
        for alias in group["aliases"]:
            index[alias.lower()] = group["canonical"]
    return index


def resolve_system_design_focus(focus: str) -> str:
    """Light dedup for system-design focuses: merge only the obvious near-duplicate
    phrasings of the same domain (exact alias match), otherwise return the focus
    unchanged so genuinely distinct domains stay separate.
    """
    return _sd_synonym_index().get(focus.strip().lower(), focus)


@lru_cache(maxsize=1)
def load_mcq_topics() -> list[dict]:
    """MCQ topic taxonomy (data/mcq_topics.json) — each {id, category, label, subtopics}."""
    data = json.loads((_DATA_DIR / "mcq_topics.json").read_text(encoding="utf-8"))
    return data["topics"]


@lru_cache(maxsize=1)
def _mcq_topic_index() -> dict[str, dict]:
    """Map each MCQ topic id AND label (lowercased) to its topic dict."""
    index: dict[str, dict] = {}
    for topic in load_mcq_topics():
        index[topic["id"].lower()] = topic
        index[topic["label"].lower()] = topic
    return index


def resolve_mcq_topic(focus: str) -> dict | None:
    """Map an MCQ `focus` (a topic id or label) to its taxonomy entry, or None if unknown."""
    return _mcq_topic_index().get((focus or "").strip().lower())


def get_company(company_id: str) -> dict | None:
    data = load_companies()
    return next((c for c in data["companies"] if c["id"] == company_id), None)


def get_rounds(company_id: str, level: str) -> list[dict]:
    company = get_company(company_id)
    if not company:
        return []
    return company["levels"].get(level, {}).get("rounds", [])


def list_company_ids() -> list[str]:
    return [c["id"] for c in load_companies()["companies"]]
