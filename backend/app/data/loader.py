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
