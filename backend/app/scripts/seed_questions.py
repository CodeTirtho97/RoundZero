"""Seed the question_bank table with generated questions.

Walks the rounds of `--type` in companies.json, derives (company, difficulty, focus)
slots, generates `--per-slot` questions for each, and inserts them.
  - Coding types (dsa/oa): generated + Judge0-validated (needs Judge0 reachable).
  - Non-coding types — open prompts (system_design/behavioral/hiring_manager/hr) and
    machine_coding build specs: LLM-only, no Judge0 — a bank fallback for those rounds.
    (technical_resume is resume-specific → not seeded.)

Run inside the backend container (DB + Judge0 reachable from there):

    python -m app.scripts.seed_questions --company google --level sde1 --type dsa --per-slot 2
    python -m app.scripts.seed_questions --company google --level sde1 --type system_design --per-slot 2
    python -m app.scripts.seed_questions --company stripe --type oa --dry-run

Notes:
  - A question is scoped by (company_id, type, difficulty) — level only flavours
    the prompt — so slots are de-duplicated across levels to save LLM/Judge0 calls.
  - Idempotent-ish: skips inserting a question whose (company_id, type, title)
    already exists. Re-running tops up rather than duplicating.

Resumable + capped (so a re-run doesn't re-burn the whole token budget):
  - RESUME: each slot is filled to `--per-slot` questions and no further. On a
    re-run, slots already at that count are skipped WITHOUT calling the LLM (the
    expensive part), so seeding continues where the previous run left off instead
    of regenerating from slot 1. Resume is inferred purely from the per-difficulty
    counts already in the DB, so it also picks up questions seeded on earlier days.
  - CAP: an upper bound on questions per (scope, type) — one scope per company id, or
    the single shared pool under `--shared`. The default is PER-TYPE (see _DEFAULT_CAPS):
    coding rounds (dsa/oa) are seeded much deeper than system-design/machine-coding and
    the conversational rounds, which need far less variety. Once a scope's bank reaches
    its cap the remaining slots for that type are skipped. `--cap N` overrides every
    type for the run (0 = unlimited); raise it later to add more — resume avoids redoing
    finished slots.
  - Caveat: resume assumes `--per-slot` is stable across runs (it's how a slot's
    "full" count is derived). Change it and the resume boundary shifts accordingly.
"""
import argparse
import asyncio
import math
import re
import sys

from sqlalchemy import select

from app.agents.question_generator import (
    OPEN_ROUND_TYPES,
    QuotaExhaustedError,
    generator_for,
)
from app.config import settings
from app.data.loader import (
    get_company,
    list_company_ids,
    resolve_competency,
    resolve_pattern,
    resolve_system_design_focus,
)
from app.db.models import QuestionBank
from app.db.session import AsyncSessionLocal
from app.services import judge0

CODING_ROUND_TYPES = {"dsa", "oa"}


def _is_daily_cap(msg: str) -> bool:
    """A 429 is fatal only when it's the per-DAY budget (Groq TPD). The per-minute
    throttle (Groq TPM) is transient — we wait it out instead of stopping the run."""
    m = msg.lower()
    return "per day" in m or "tpd" in m


def _retry_seconds(msg: str, default: float = 15.0) -> float:
    """Pull the suggested wait out of a Groq rate-limit message ('try again in 11.23s')."""
    found = re.search(r"try again in ([\d.]+)\s*s", msg)
    return min(float(found.group(1)) + 1.0, 65.0) if found else default
# Non-coding generated types: focus-based slots, LLM-only, no Judge0. Open prompts +
# machine-coding build specs share this path (different generators via generator_for).
NONCODING_ROUND_TYPES = OPEN_ROUND_TYPES | {"machine_coding"}


def _collect_slots(company_ids: list[str], levels: set[str] | None, shared: bool = False) -> list[dict]:
    """Build de-duplicated coding generation slots.

    Normal mode keys slots by (company, difficulty, pattern). `shared` mode keys by
    (difficulty, pattern) across ALL companies and sets company_id=None, so one
    generated question lands in the global pool reusable by every company's matching
    slot — seeding patterns once instead of 15× is the big token saver.
    """
    seen: set[tuple] = set()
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
                    key = (rnd["difficulty"], pattern_id) if shared else (cid, rnd["difficulty"], pattern_id)
                    if key in seen:
                        continue
                    seen.add(key)
                    slots.append(
                        {
                            "company_id": None if shared else cid,
                            "level": level,  # first level this slot was seen at
                            "difficulty": rnd["difficulty"],
                            "focus": focus,
                        }
                    )
    return slots


def _collect_open_slots(
    company_ids: list[str], levels: set[str] | None, target_type: str, shared: bool = False
) -> list[dict]:
    """Slots for a non-coding round type. Shared mode dedups by (difficulty, focus), company_id=None."""
    seen: set[tuple] = set()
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
                if rnd["type"] != target_type:
                    continue
                for focus in rnd.get("focus", []) or [""]:
                    # Behavioral focuses are phrased a dozen different ways per competency
                    # across companies. In the SHARED pool collapse them onto a canonical
                    # competency so the pool dedups to ~a dozen competencies instead of ~100
                    # raw strings; per-company seeding keeps the raw focus (company flavour).
                    slot_focus = focus
                    if shared and target_type == "behavioral" and focus:
                        slot_focus = resolve_competency(focus)["label"]
                    elif shared and target_type == "system_design" and focus:
                        slot_focus = resolve_system_design_focus(focus)
                    key = (rnd["difficulty"], slot_focus) if shared else (cid, rnd["difficulty"], slot_focus)
                    if key in seen:
                        continue
                    seen.add(key)
                    slots.append(
                        {
                            "company_id": None if shared else cid,
                            "level": level,
                            "difficulty": rnd["difficulty"],
                            "focus": slot_focus,
                        }
                    )
    return slots


def _row_pattern(tags) -> str:
    """Recover a banked coding row's pattern from its free-text tags — no LLM call.

    The generator lists the pattern among the tags (e.g. 'Dynamic Programming',
    'binary search', 'Graphs'), so resolve_pattern maps the first tag that lands on a
    specific pattern. Rows carrying only generic tags fall back to 'practical'."""
    for tag in tags or []:
        pid = resolve_pattern(str(tag))["id"]
        if pid != "practical":
            return pid
    return "practical"


async def _existing_state(
    session, company_id: str | None, qtype: str
) -> tuple[set[str], dict[str, int], dict[tuple[str, str], int]]:
    """Snapshot what's already banked for (company_id, type):
      - the set of titles (dup-skip),
      - a difficulty -> count map (per-scope cap), and
      - a (difficulty, pattern) -> count map (pattern-accurate resume + coverage),
        where the pattern is recovered from each row's tags via resolve_pattern."""
    rows = await session.execute(
        select(QuestionBank.title, QuestionBank.difficulty, QuestionBank.tags).where(
            QuestionBank.company_id == company_id, QuestionBank.type == qtype
        )
    )
    titles: set[str] = set()
    by_difficulty: dict[str, int] = {}
    by_pattern: dict[tuple[str, str], int] = {}
    for title, difficulty, tags in rows.all():
        titles.add(title)
        by_difficulty[difficulty] = by_difficulty.get(difficulty, 0) + 1
        pid = _row_pattern(tags)
        by_pattern[(difficulty, pid)] = by_pattern.get((difficulty, pid), 0) + 1
    return titles, by_difficulty, by_pattern


# Order to seed a full loop's types in (coding first, then build/open).
_SEED_ORDER = ["dsa", "oa", "machine_coding", "system_design", "behavioral", "hiring_manager", "hr"]

# Per-type question-bank targets (max questions per scope, per type). Coding rounds
# reward variety far more than the conversational/design rounds — a candidate is shown
# many distinct DSA/OA problems, but only a handful of system-design or machine-coding
# prompts and behavioral questions — so coding is seeded much deeper. `--cap N` overrides
# all of these for the run; `--cap 0` removes the ceiling entirely.
_DEFAULT_CAPS = {
    "dsa": 300,
    "oa": 300,
    "system_design": 150,
    "machine_coding": 80,
    "behavioral": 80,
    "hiring_manager": 50,
    "hr": 50,
}
_FALLBACK_CAP = 100  # any type not listed above


def _cap_for(target_type: str, override: int | None) -> float:
    """Resolve the per-scope cap for a type: an explicit --cap wins; otherwise the
    per-type default. A non-positive value means no cap (unlimited)."""
    raw = override if override is not None else _DEFAULT_CAPS.get(target_type, _FALLBACK_CAP)
    return raw if raw > 0 else float("inf")


# Per-topic targets for CODING types are frequency-weighted: a topic asked by many
# (company × level × round) gets more questions than a rarely-asked one, instead of a
# flat count for every topic. Floor/cap below; the curve is sqrt to soften the long tail.
_TARGET_FLOOR = 2
_TARGET_CAP = 8


def _weighted_target(freq: int, fmin: int, fmax: int) -> int:
    """Map a topic's occurrence frequency onto a question target in [floor, cap].

    sqrt scaling: a few very-high-frequency topics don't flatten everything else to the
    floor, and rare topics still sit at the floor (so no coding round is ever empty)."""
    if fmax <= fmin:
        return _TARGET_FLOOR
    scaled = (math.sqrt(freq) - math.sqrt(fmin)) / (math.sqrt(fmax) - math.sqrt(fmin))
    return max(_TARGET_FLOOR, min(_TARGET_CAP, round(_TARGET_FLOOR + (_TARGET_CAP - _TARGET_FLOOR) * scaled)))


def _build_coding_targets(company_ids: list[str], levels: set[str] | None, shared: bool) -> dict[tuple, int]:
    """Frequency-weighted per-topic targets for coding types over the selected scope.

    Counts how often each (difficulty, pattern) is asked across the targeted
    (company × level × round × focus), then maps each frequency onto [floor, cap].
    Keyed by (difficulty, pattern) when shared (one global pool), else
    (company_id, difficulty, pattern). The min/max span the whole selection so dsa and
    oa share one scale (a lower-demand type gets proportionally smaller targets)."""
    freq: dict[tuple, int] = {}
    for cid in company_ids:
        company = get_company(cid)
        if not company:
            continue
        for level, level_cfg in company["levels"].items():
            if levels and level not in levels:
                continue
            for rnd in level_cfg["rounds"]:
                if rnd["type"] not in CODING_ROUND_TYPES:
                    continue
                for focus in rnd.get("focus", []):
                    pid = resolve_pattern(focus)["id"]
                    key = (rnd["difficulty"], pid) if shared else (cid, rnd["difficulty"], pid)
                    freq[key] = freq.get(key, 0) + 1
    if not freq:
        return {}
    fmin, fmax = min(freq.values()), max(freq.values())
    return {k: _weighted_target(v, fmin, fmax) for k, v in freq.items()}


# Per-type depth for OPEN/build slots: how many prompts to generate per (difficulty, focus).
# Flat per type (coding is frequency-weighted instead). The right depth depends on where a
# type's variety comes from:
#   - behavioral focuses are normalized to ~12 canonical competencies in the shared pool
#     (resolve_competency), so breadth alone is thin — 2 per competency gives variety.
#   - hr / hiring_manager have FEW focuses, so within-focus depth is the only variety knob.
#   - system_design / machine_coding prompts are individually rich; a couple per focus is plenty.
# An explicit --per-slot overrides every type (kept for one-off runs and tests).
_OPEN_PER_SLOT = {
    "behavioral": 2,
    "hr": 3,
    "hiring_manager": 3,
    "system_design": 2,
    "machine_coding": 2,
}
_OPEN_PER_SLOT_DEFAULT = 2


def _open_depth(target_type: str, args: argparse.Namespace) -> int:
    """Per-slot depth for an open/build type: an explicit --per-slot wins, else the per-type default."""
    if args.per_slot is not None:
        return args.per_slot
    return _OPEN_PER_SLOT.get(target_type, _OPEN_PER_SLOT_DEFAULT)


def _open_label(args: argparse.Namespace) -> str:
    """How the open-type depth is described in run headers."""
    return f"{args.per_slot}/slot (--per-slot override)" if args.per_slot is not None else "per-type depth"


def _slot_target(slot: dict, target_type: str, args: argparse.Namespace, coding_targets: dict[tuple, int]) -> int:
    """The number of questions wanted for one slot: frequency-weighted for coding,
    per-type depth for open/build types (whose focuses aren't a fixed pattern set)."""
    if target_type in NONCODING_ROUND_TYPES:
        return _open_depth(target_type, args)
    pid = resolve_pattern(slot["focus"])["id"]
    key = (slot["difficulty"], pid) if args.shared else (slot["company_id"], slot["difficulty"], pid)
    return coding_targets.get(key, _TARGET_FLOOR)


def _loop_types(company_ids: list[str], levels: set[str] | None) -> list[str]:
    """Seedable round types actually present in the targeted (company, level) loops."""
    present: set[str] = set()
    for cid in company_ids:
        company = get_company(cid)
        if not company:
            continue
        for level, level_cfg in company["levels"].items():
            if levels and level not in levels:
                continue
            for rnd in level_cfg["rounds"]:
                if rnd["type"] in (CODING_ROUND_TYPES | NONCODING_ROUND_TYPES):
                    present.add(rnd["type"])
    return [t for t in _SEED_ORDER if t in present]


async def _seed_type(
    session, target_type: str, company_ids: list[str], levels: set[str] | None,
    args: argparse.Namespace, totals: dict[str, int], coding_targets: dict[tuple, int],
) -> bool:
    """Seed one round type within an open session. Returns True if Groq quota was hit."""
    is_noncoding = target_type in NONCODING_ROUND_TYPES
    slots = (
        _collect_open_slots(company_ids, levels, target_type, shared=args.shared)
        if is_noncoding
        else _collect_slots(company_ids, levels, shared=args.shared)
    )
    if args.limit:
        slots = slots[: args.limit]
    if is_noncoding and args.cap is None:
        # Self-sizing: cover every focus to its per-type depth and no further. A flat cap
        # below slots×depth would truncate coverage order-dependently — the tail of the slot
        # list starves — so derive the ceiling from the actual slot count instead.
        cap = len(slots) * _open_depth(target_type, args)
    else:
        cap = _cap_for(target_type, args.cap)
    cap_label = "∞" if cap == float("inf") else int(cap)
    per_slot_label = f"{_open_depth(target_type, args)}" if is_noncoding else f"weighted {_TARGET_FLOOR}-{_TARGET_CAP}"
    print(f"\n=== type='{target_type}' | {len(slots)} slots | {per_slot_label}/slot | cap={cap_label}/scope ===")

    gen = generator_for(target_type)
    # Per-scope (company_id) bookkeeping, lazily loaded the first time a scope is seen:
    #   state[cid]    = (existing titles, existing difficulty->count snapshot at run start)
    #   inserted[cid] = questions inserted for this scope during THIS run (cap accounting)
    #   slot_pos      = (cid, difficulty) -> how many slots of that bucket we've passed,
    #                   used to map a slot onto its slice of the bucket's count for resume.
    state: dict[str | None, tuple[set[str], dict[str, int]]] = {}
    inserted: dict[str | None, int] = {}
    slot_pos: dict[tuple[str | None, str], int] = {}
    capped: set[str | None] = set()

    for idx, slot in enumerate(slots, 1):
        cid = slot["company_id"]
        difficulty = slot["difficulty"]
        if cid not in state and not args.dry_run:
            state[cid] = await _existing_state(session, cid, target_type)
            inserted[cid] = 0
        titles, by_difficulty, by_pattern = state.get(cid, (set(), {}, {}))
        header = f"[{idx}/{len(slots)}] {cid or 'shared'}/{slot['level']} {difficulty} — {slot['focus']}"

        scope_total = sum(by_difficulty.values()) + inserted.get(cid, 0)
        if scope_total >= cap:
            if cid not in capped:
                capped.add(cid)
                print(f"{header}\n    ⛔ cap {cap_label} reached for {cid or 'shared'}/{target_type} — skipping remaining slots.")
            continue

        # Resume — how many of THIS slot's target are already banked.
        #   Coding (dsa/oa): pattern-accurate. The slot's pattern is recovered for every
        #     banked row from its tags, so a slot counts as "done" only when ITS pattern
        #     has per_slot questions. A pattern that failed to generate (e.g. graph
        #     algorithms crashing in Judge0) is correctly retried on a re-run instead of
        #     being masked by a fuller sibling pattern in the same difficulty.
        #   Open/build types: tags aren't a fixed pattern set, so fall back to the
        #     positional split of the (scope, difficulty) bucket (slot i owns
        #     questions [i*per_slot, (i+1)*per_slot) of that bucket's count).
        slot_target = _slot_target(slot, target_type, args, coding_targets)
        if is_noncoding:
            i = slot_pos.get((cid, difficulty), 0)
            slot_pos[(cid, difficulty)] = i + 1
            have = 0 if args.dry_run else max(0, min(slot_target, by_difficulty.get(difficulty, 0) - i * slot_target))
        else:
            pid = resolve_pattern(slot["focus"])["id"]
            have = 0 if args.dry_run else min(slot_target, by_pattern.get((difficulty, pid), 0))
        room = cap - scope_total  # cap headroom for this scope (may be inf)
        need = int(min(slot_target - have, room))

        print(header)
        if need <= 0:
            totals["slots_skipped"] += 1
            print(f"    ⏭ already has {have}/{slot_target} — skipping (resume, no LLM call).")
            continue
        if have:
            print(f"    ↻ topping up: {have}/{slot_target} present, generating {need} more.")

        for _ in range(need):
            # Retry transient per-minute (TPM) throttles by waiting them out; only the
            # per-day (TPD) cap actually stops the run. (The live path fails fast instead.)
            while True:
                try:
                    result = await gen(
                        company_id=cid,
                        level=slot["level"],
                        round_type=target_type,
                        difficulty=slot["difficulty"],
                        focus=slot["focus"],
                    )
                    break
                except QuotaExhaustedError as e:
                    msg = str(e)
                    if _is_daily_cap(msg):
                        print(f"    ⏹ Daily Groq token quota (TPD) exhausted — stopping early.\n      {e}")
                        return True
                    wait = _retry_seconds(msg)
                    print(f"    ⏳ per-minute rate limit (TPM) — waiting {wait:.0f}s, then continuing…")
                    await asyncio.sleep(wait)

            if result.question is None:
                totals["failed"] += 1
                print(f"    ✗ failed after {result.attempts} attempt(s): {result.error}")
                for f in result.failures:
                    print(f"        - {f}")
                continue

            totals["generated"] += 1
            payload = result.question
            title = payload["title"]
            detail = "prompt" if is_noncoding else f"{len(payload.get('test_cases') or [])} cases"
            print(f"    ✓ '{title}' ({detail}, attempt {result.attempts})")

            if args.dry_run:
                continue
            if title in titles:
                totals["skipped"] += 1
                print("        · duplicate title — skipped insert")
                continue
            session.add(QuestionBank(**payload))
            titles.add(title)
            inserted[cid] = inserted.get(cid, 0) + 1
            totals["inserted"] += 1
    return False


async def _coverage_report(args: argparse.Namespace, company_ids: list[str], levels: set[str] | None, types: list[str]) -> int:
    """Read-only: for every expected slot, report banked vs target and flag GAP / OVER.

    No LLM calls, no inserts — purely the DB + the same slot math the seeder uses.
    Coding slots are reported per (difficulty, pattern) against the frequency-weighted
    target, recovering each banked row's pattern from its tags — so it flags both
    under-supply (GAP) and over-supply (OVER, a trim candidate). Open/build slots use
    the flat --per-slot target on a positional bucket split (tags aren't a fixed set)."""
    coding_targets = _build_coding_targets(company_ids, levels, args.shared)
    grand_gaps = grand_over = 0
    fill: list[str] = []
    over_types: list[str] = []
    print(f"Coverage report | types={types} | coding targets weighted {_TARGET_FLOOR}-{_TARGET_CAP} "
          f"by topic frequency, open={_open_label(args)} | "
          f"scope={'shared pool' if args.shared else 'per-company'} (no LLM calls)")
    async with AsyncSessionLocal() as session:
        for target_type in types:
            is_noncoding = target_type in NONCODING_ROUND_TYPES
            slots = (
                _collect_open_slots(company_ids, levels, target_type, shared=args.shared)
                if is_noncoding
                else _collect_slots(company_ids, levels, shared=args.shared)
            )
            print(f"\n=== {target_type} | {len(slots)} slots ===")
            state: dict[str | None, tuple] = {}
            slot_pos: dict[tuple[str | None, str], int] = {}
            type_gaps = type_over = 0
            for slot in slots:
                cid = slot["company_id"]
                difficulty = slot["difficulty"]
                target = _slot_target(slot, target_type, args, coding_targets)
                if cid not in state:
                    state[cid] = await _existing_state(session, cid, target_type)
                _titles, by_difficulty, by_pattern = state[cid]
                if is_noncoding:
                    # Positional bucket split: can't exceed the bucket, so no OVER signal.
                    i = slot_pos.get((cid, difficulty), 0)
                    slot_pos[(cid, difficulty)] = i + 1
                    banked = max(0, min(target, by_difficulty.get(difficulty, 0) - i * target))
                    topic = slot["focus"] or "(general)"
                else:
                    topic = resolve_pattern(slot["focus"])["id"]
                    banked = by_pattern.get((difficulty, topic), 0)  # raw — may exceed target
                if banked < target:
                    type_gaps += 1
                    mark = "GAP "
                elif banked > target:
                    type_over += 1
                    mark = "OVER"
                else:
                    mark = "ok  "
                print(f"  [{mark}] {(cid or 'shared'):8} {difficulty:6} {str(topic):24} {banked}/{target}")
            grand_gaps += type_gaps
            grand_over += type_over
            print(f"  → {type_gaps} gap(s), {type_over} over-supplied in {target_type}")
            if type_gaps:
                scope = "--shared " if args.shared else (f"--company {args.company} " if args.company else "")
                lvl = f"--level {args.level} " if args.level and not args.shared else ""
                fill.append(f"  docker compose exec backend python -m app.scripts.seed_questions "
                            f"{scope}{lvl}--type {target_type}")
            if type_over:
                over_types.append(target_type)
    print(f"\nTotal: {grand_gaps} gap(s), {grand_over} over-supplied topic(s) (no LLM calls were made)")
    if fill:
        print("\nFill gaps by running (resume now skips every covered slot, incl. per-pattern for coding):")
        for cmd in fill:
            print(cmd)
    if over_types:
        print(f"\nOver-supplied in: {', '.join(over_types)}. These are trim candidates — the banked "
              "count exceeds the weighted target. Trimming is semantic (drop near-duplicates first), "
              "so do it deliberately rather than by a flag.")
    if not fill and not over_types:
        print("Everything is at target. 🎉")
    return 0


async def run(args: argparse.Namespace) -> int:
    company_ids = (
        [c.strip() for c in args.company.split(",")] if args.company else list_company_ids()
    )
    levels = {lvl.strip() for lvl in args.level.split(",")} if args.level else None

    if args.shared:
        # The shared pool is global (company_id=NULL) — collect slots from EVERY company
        # and level so one question covers the matching slot for all of them.
        company_ids = list_company_ids()
        levels = None
        print("Shared mode: seeding the global pool (company_id=NULL); --company/--level ignored for slots.")

    # `--type all` seeds every seedable round type present in the targeted loops.
    if args.type == "all":
        types = _loop_types(company_ids, levels)
        if not types:
            print("No seedable round types found for the selected company/level.", file=sys.stderr)
            return 1
    else:
        types = [args.type]

    # Coverage is read-only — report and exit before any generate-only guards.
    if args.coverage:
        return await _coverage_report(args, company_ids, levels, types)

    if not settings.GROQ_API_KEY:
        print("ERROR: GROQ_API_KEY is not set — cannot generate questions.", file=sys.stderr)
        return 1

    # Judge0 is only needed to validate executable (coding) questions.
    if any(t in CODING_ROUND_TYPES for t in types) and not await judge0.health_check():
        print(
            f"ERROR: Judge0 at {settings.JUDGE0_URL} is unreachable — validation would fail.",
            file=sys.stderr,
        )
        return 1

    coding_targets = _build_coding_targets(company_ids, levels, args.shared)
    print(f"Seeding types={types} | provider=groq | coding targets weighted "
          f"{_TARGET_FLOOR}-{_TARGET_CAP}, open={_open_label(args)} | dry_run={args.dry_run}")

    totals = {"generated": 0, "inserted": 0, "skipped": 0, "failed": 0, "slots_skipped": 0}
    quota_hit = False

    async with AsyncSessionLocal() as session:
        for target_type in types:
            quota_hit = await _seed_type(session, target_type, company_ids, levels, args, totals, coding_targets)
            if quota_hit:
                break
        # Persist whatever we gathered, even if we stopped early on quota.
        if not args.dry_run and totals["inserted"]:
            await session.commit()

    print(
        f"\nDone. generated={totals['generated']} inserted={totals['inserted']} "
        f"skipped={totals['skipped']} failed={totals['failed']} "
        f"slots_skipped={totals['slots_skipped']} (resume/cap, no LLM call)"
        + (" (stopped early: quota)" if quota_hit else "")
    )
    return 2 if quota_hit and totals["generated"] == 0 else 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Seed question_bank with validated coding questions.")
    p.add_argument("--company", help="comma-separated company ids (default: all)")
    p.add_argument("--level", help="comma-separated levels to restrict to, e.g. sde1,sde2")
    p.add_argument("--type", default="dsa", choices=[*sorted(CODING_ROUND_TYPES | NONCODING_ROUND_TYPES), "all"],
                   help="round type to seed: coding (dsa/oa), machine_coding (build spec), open "
                   "(system_design/behavioral/hiring_manager/hr), or 'all' to seed every type present "
                   "in the targeted loop(s)")
    _depth_help = ", ".join(f"{t}={n}" for t, n in _OPEN_PER_SLOT.items())
    p.add_argument("--per-slot", type=int, default=None,
                   help="OVERRIDE questions per slot for OPEN/build types; applies to ALL types for "
                   f"the run. Omit to use the per-type defaults ({_depth_help}, else {_OPEN_PER_SLOT_DEFAULT}). "
                   "Coding types (dsa/oa) ignore this — their per-topic target is frequency-weighted "
                   f"in [{_TARGET_FLOOR}, {_TARGET_CAP}] from how often each topic is asked across companies.")
    _caps_help = ", ".join(f"{t}={c}" for t, c in _DEFAULT_CAPS.items())
    p.add_argument("--cap", type=int, default=None,
                   help="max questions per (scope, type) — one scope per company id, or the single "
                   "shared pool under --shared. Already-banked questions count toward it, so a re-run "
                   "tops up to the cap and stops. Omit to use the per-type defaults (" + _caps_help +
                   "); pass a value to override ALL types for this run; pass 0 for no cap.")
    p.add_argument("--shared", action="store_true",
                   help="seed the GLOBAL pool (company_id=NULL), reusable across all companies; "
                   "dedups slots by (difficulty, pattern) and ignores --company/--level for collection")
    p.add_argument("--limit", type=int, help="cap number of slots (useful for testing)")
    p.add_argument("--dry-run", action="store_true", help="generate + validate but do not insert")
    p.add_argument("--coverage", action="store_true",
                   help="READ-ONLY: report banked vs --per-slot target per (type, difficulty, pattern) "
                   "and flag gaps. No LLM calls, no inserts. Pattern is recovered from each row's tags. "
                   "Combine with --shared/--company/--level/--type (use --type all for the full picture).")
    return p


def main() -> None:
    args = build_parser().parse_args()
    raise SystemExit(asyncio.run(run(args)))


if __name__ == "__main__":
    main()
