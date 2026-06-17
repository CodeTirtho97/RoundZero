"""Seed the question_bank table with generated + Judge0-validated coding questions.

Walks the coding rounds in companies.json, derives (company, difficulty, focus)
slots, generates `--per-slot` validated questions for each, and inserts them.

Run inside the backend container (DB + Judge0 reachable from there):

    python -m app.scripts.seed_questions --per-slot 2
    python -m app.scripts.seed_questions --company google,meta --dry-run
    python -m app.scripts.seed_questions --type oa --company stripe --limit 5

Notes:
  - A question is scoped by (company_id, type, difficulty) — level only flavours
    the prompt — so slots are de-duplicated across levels to save LLM/Judge0 calls.
  - Idempotent-ish: skips inserting a question whose (company_id, type, title)
    already exists. Re-running tops up rather than duplicating.
"""
import argparse
import asyncio
import sys

from sqlalchemy import select

from app.agents.question_generator import QuotaExhaustedError, generate_question
from app.config import settings
from app.data.loader import get_company, list_company_ids, resolve_pattern
from app.db.models import QuestionBank
from app.db.session import AsyncSessionLocal
from app.services import judge0

CODING_ROUND_TYPES = {"dsa", "oa"}


def _collect_slots(company_ids: list[str], levels: set[str] | None) -> list[dict]:
    """Build de-duplicated (company_id, difficulty, focus) generation slots."""
    seen: set[tuple[str, str, str]] = set()
    slots: list[dict] = []
    for cid in company_ids:
        company = get_company(cid)
        if not company:
            print(f"  ! skipping unknown company '{cid}'", file=sys.stderr)
            continue
        for level, level_cfg in company["levels"].items():
            if levels and level not in levels:
                continue
            for rnd in level_cfg["rounds"]:
                if rnd["type"] not in CODING_ROUND_TYPES:
                    continue
                for focus in rnd.get("focus", []):
                    # Dedup by pattern (not raw focus) so synonyms don't double up.
                    pattern_id = resolve_pattern(focus)["id"]
                    key = (cid, rnd["difficulty"], pattern_id)
                    if key in seen:
                        continue
                    seen.add(key)
                    slots.append(
                        {
                            "company_id": cid,
                            "level": level,  # first level this slot was seen at
                            "difficulty": rnd["difficulty"],
                            "focus": focus,
                        }
                    )
    return slots


async def _existing_titles(session, company_id: str, qtype: str) -> set[str]:
    rows = await session.execute(
        select(QuestionBank.title).where(
            QuestionBank.company_id == company_id, QuestionBank.type == qtype
        )
    )
    return {t for (t,) in rows.all()}


async def run(args: argparse.Namespace) -> int:
    if not settings.GROQ_API_KEY:
        print("ERROR: GROQ_API_KEY is not set — cannot generate questions.", file=sys.stderr)
        return 1

    if not await judge0.health_check():
        print(
            f"ERROR: Judge0 at {settings.JUDGE0_URL} is unreachable — validation would fail.",
            file=sys.stderr,
        )
        return 1

    company_ids = (
        [c.strip() for c in args.company.split(",")] if args.company else list_company_ids()
    )
    levels = {lvl.strip() for lvl in args.level.split(",")} if args.level else None

    slots = _collect_slots(company_ids, levels)
    if args.limit:
        slots = slots[: args.limit]

    total_slots = len(slots)
    print(
        f"Seeding type='{args.type}' | {total_slots} slots | "
        f"{args.per_slot} question(s)/slot | dry_run={args.dry_run}\n"
    )

    generated = inserted = skipped = failed = 0
    quota_hit = False

    async with AsyncSessionLocal() as session:
        # cache existing titles per company to skip duplicates cheaply
        title_cache: dict[str, set[str]] = {}

        for idx, slot in enumerate(slots, 1):
            if quota_hit:
                break
            cid = slot["company_id"]
            if cid not in title_cache and not args.dry_run:
                title_cache[cid] = await _existing_titles(session, cid, args.type)

            print(
                f"[{idx}/{total_slots}] {cid}/{slot['level']} "
                f"{slot['difficulty']} — {slot['focus']}"
            )

            for _ in range(args.per_slot):
                try:
                    result = await generate_question(
                        company_id=cid,
                        level=slot["level"],
                        round_type=args.type,
                        difficulty=slot["difficulty"],
                        focus=slot["focus"],
                    )
                except QuotaExhaustedError as e:
                    print(f"    ⏹ Groq token quota exhausted — stopping early.\n      {e}")
                    quota_hit = True
                    break

                if result.question is None:
                    failed += 1
                    print(f"    ✗ failed after {result.attempts} attempt(s): {result.error}")
                    for f in result.failures:
                        print(f"        - {f}")
                    continue

                generated += 1
                payload = result.question
                title = payload["title"]
                n_cases = len(payload["test_cases"])
                print(f"    ✓ '{title}' ({n_cases} cases, attempt {result.attempts})")

                if args.dry_run:
                    continue

                if title in title_cache.get(cid, set()):
                    skipped += 1
                    print("        · duplicate title — skipped insert")
                    continue

                session.add(QuestionBank(**payload))
                title_cache.setdefault(cid, set()).add(title)
                inserted += 1

        # Persist whatever we gathered, even if we stopped early on quota.
        if not args.dry_run and inserted:
            await session.commit()

    print(
        f"\nDone. generated={generated} inserted={inserted} "
        f"skipped={skipped} failed={failed}"
        + (" (stopped early: quota)" if quota_hit else "")
    )
    return 2 if quota_hit and generated == 0 else 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Seed question_bank with validated coding questions.")
    p.add_argument("--company", help="comma-separated company ids (default: all)")
    p.add_argument("--level", help="comma-separated levels to restrict to, e.g. sde1,sde2")
    p.add_argument("--type", default="dsa", choices=sorted(CODING_ROUND_TYPES),
                   help="question_bank.type to store under (default: dsa)")
    p.add_argument("--per-slot", type=int, default=2, help="questions per (company,difficulty,pattern) slot")
    p.add_argument("--limit", type=int, help="cap number of slots (useful for testing)")
    p.add_argument("--dry-run", action="store_true", help="generate + validate but do not insert")
    return p


def main() -> None:
    args = build_parser().parse_args()
    raise SystemExit(asyncio.run(run(args)))


if __name__ == "__main__":
    main()
