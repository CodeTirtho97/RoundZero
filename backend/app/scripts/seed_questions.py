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

The bank is a FALLBACK ONLY — live rounds generate fresh questions and use the bank just
when generation fails — so quantities are small and frequency-weighted, never fixed per type:
  - TARGETS: each slot wants a frequency-weighted count in a per-type range (coding 2-6 since
    DSA/OA dominate every loop; conversational/design rounds 1-3), derived from how often that
    (difficulty, topic) is asked across (company × level × round × focus). A topic many
    companies ask gets more fallbacks; a rare one gets the floor.
  - RESUME: each slot is filled to its weighted target and no further. On a re-run, covered
    slots are skipped WITHOUT calling the LLM, so seeding continues where it left off. Resume
    is inferred from the per-difficulty counts already in the DB (picks up earlier days too).
  - CAP: there is NO per-type ceiling — the weighted targets bound the total. `--cap N` is an
    optional manual ceiling per (scope, type) to truncate a run early (0/omitted = no cap).
  - Caveat: resume assumes the weighted targets are stable across runs (they derive a slot's
    "full" count). They only change if companies.json or the floor/cap change.
"""
import argparse
import asyncio
import math
import re
import sys

from sqlalchemy import select

from app.agents.question_generator import (
    MCQ_ROUND_TYPE,
    OPEN_ROUND_TYPES,
    QuotaExhaustedError,
    generator_for,
)
from app.config import settings
from app.data.loader import (
    get_company,
    list_company_ids,
    load_mcq_topics,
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

# MCQ_DIFFICULTIES — MCQ sections span the full band; seed each topic at all three.
MCQ_DIFFICULTIES = ("easy", "medium", "hard")


def _is_llm_only(target_type: str) -> bool:
    """True for types with no Judge0 validation and tag-based (non-pattern) resume — the open
    prompts, machine-coding specs, and MCQs."""
    return target_type in NONCODING_ROUND_TYPES or target_type == MCQ_ROUND_TYPE


def _collect_mcq_slots() -> list[dict]:
    """MCQ slots: one per (topic, SUBTOPIC, difficulty) from the taxonomy, company-agnostic
    (company_id=None).

    MCQs aren't a companies.json round type — they're an OA SECTION drawn from a fixed topic set
    (data/mcq_topics.json), and CS fundamentals are universal, so they always seed the shared
    pool. Slotting per subtopic (not just per topic) GUARANTEES every concept is covered at every
    difficulty instead of leaving it to random sampling. `focus` carries 'topic_id::subtopic' so
    the generator targets that exact concept. ~46 subtopics x 3 difficulties = ~138 slots."""
    return [
        {"company_id": None, "level": "sde2", "difficulty": difficulty, "focus": f"{topic['id']}::{subtopic}"}
        for topic in load_mcq_topics()
        for subtopic in (topic.get("subtopics") or [topic["label"]])
        for difficulty in MCQ_DIFFICULTIES
    ]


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
                    slot_focus = _open_slot_focus(target_type, focus, shared)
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

# The seeded bank is a FALLBACK ONLY: every live round generates a fresh question and only
# drops to the bank when generation fails (see question_service). So we store a DECENT, not
# deep, pool — a small frequency-weighted target per (difficulty, topic) driven purely by how
# often that topic is actually asked across (company × level × round × focus). NOTHING is a
# fixed per-type number: a topic many companies ask gets a few fallbacks, a rare one gets the
# floor. The total is bounded by these targets, so there's no per-type cap (only an optional
# manual --cap ceiling). sqrt curve softens the long tail.
# Per-type weighted range [floor, cap] for the fallback target. Most rounds are once-per-loop
# and stay lean [1, 3], but DSA/OA dominate every loop (>50% of rounds are coding) and a
# candidate sees many distinct problems, so coding gets a deeper range. Still occurrence-driven:
# within a type the count tracks how often each topic is actually asked.
_TARGET_RANGE = {
    "dsa": (2, 6),
    "oa": (2, 6),
    # MCQs are served from the bank (you can't live-generate 10 at OA start) and are cheap
    # (LLM-only, no Judge0), so seed a DEEP pool for real variety: a flat count per
    # (topic, subtopic, difficulty) slot. ~138 slots x 3 = ~414 distinct MCQs. No companies.json
    # occurrence to weight by, so floor==cap gives the flat per-slot count.
    "mcq": (3, 3),
}
_DEFAULT_RANGE = (1, 3)  # conversational/design rounds — fallback only, kept lean


def _range_for(target_type: str) -> tuple[int, int]:
    """The [floor, cap] weighted range for a round type."""
    return _TARGET_RANGE.get(target_type, _DEFAULT_RANGE)


def _weighted_target(freq: int, fmin: int, fmax: int, floor: int, cap: int) -> int:
    """Map a topic's occurrence frequency onto a fallback target in [floor, cap].

    sqrt scaling: a few very-high-frequency topics don't flatten everything else to the
    floor, and rare topics still sit at the floor (so no slot is ever empty)."""
    if fmax <= fmin:
        return floor
    scaled = (math.sqrt(freq) - math.sqrt(fmin)) / (math.sqrt(fmax) - math.sqrt(fmin))
    return max(floor, min(cap, round(floor + (cap - floor) * scaled)))


def _open_slot_focus(target_type: str, focus: str, shared: bool) -> str:
    """The focus a SHARED open/build slot is keyed by: behavioral collapses to a canonical
    competency and system_design merges obvious synonym domains; everything else is raw.
    Used by both slot collection and the target builder so their keys line up."""
    if shared and focus and target_type == "behavioral":
        return resolve_competency(focus)["label"]
    if shared and focus and target_type == "system_design":
        return resolve_system_design_focus(focus)
    return focus


def _topic_of(target_type: str, focus: str, shared: bool) -> str:
    """The topic a slot is weighted/keyed by: the DSA pattern for coding, the normalized
    focus for open/build types."""
    if target_type in CODING_ROUND_TYPES:
        return resolve_pattern(focus)["id"]
    return _open_slot_focus(target_type, focus, shared)


def _build_targets(company_ids: list[str], levels: set[str] | None, target_type: str, shared: bool) -> dict[tuple, int]:
    """Frequency-weighted fallback target per (difficulty, topic) for ANY round type.

    Counts how often each topic is asked across the targeted (company × level × round ×
    focus), then maps each frequency onto [floor, cap]. 'topic' is the DSA pattern for
    coding or the normalized focus for open/build types. Keyed by (difficulty, topic) when
    shared (one global pool), else (company_id, difficulty, topic). Coding shares one scale
    across dsa+oa; open/build types are scaled per type."""
    is_coding = target_type in CODING_ROUND_TYPES
    want_types = CODING_ROUND_TYPES if is_coding else {target_type}
    freq: dict[tuple, int] = {}
    for cid in company_ids:
        company = get_company(cid)
        if not company:
            continue
        for level, level_cfg in company["levels"].items():
            if levels and level not in levels:
                continue
            for rnd in level_cfg["rounds"]:
                if rnd["type"] not in want_types:
                    continue
                for focus in (rnd.get("focus", []) or ([] if is_coding else [""])):
                    topic = _topic_of(rnd["type"], focus, shared)
                    key = (rnd["difficulty"], topic) if shared else (cid, rnd["difficulty"], topic)
                    freq[key] = freq.get(key, 0) + 1
    if not freq:
        return {}
    floor, cap = _range_for(target_type)
    fmin, fmax = min(freq.values()), max(freq.values())
    return {k: _weighted_target(v, fmin, fmax, floor, cap) for k, v in freq.items()}


def _run_label(args: argparse.Namespace, target_type: str | None = None) -> str:
    """How the per-slot target is described in run headers."""
    if args.per_slot is not None:
        return f"flat {args.per_slot}/slot (--per-slot override)"
    if target_type is not None:
        floor, cap = _range_for(target_type)
        return f"frequency-weighted {floor}-{cap} by occurrence"
    return "frequency-weighted by occurrence (coding deeper)"


def _slot_target(slot: dict, target_type: str, args: argparse.Namespace, targets: dict[tuple, int]) -> int:
    """Questions wanted for one slot: the frequency-weighted fallback target for the slot's
    (difficulty, topic), unless --per-slot forces a flat count for the run."""
    if args.per_slot is not None:
        return args.per_slot
    # Open slots already carry their normalized focus; coding slots carry a raw focus.
    topic = resolve_pattern(slot["focus"])["id"] if target_type in CODING_ROUND_TYPES else slot["focus"]
    key = (slot["difficulty"], topic) if args.shared else (slot["company_id"], slot["difficulty"], topic)
    return targets.get(key, _range_for(target_type)[0])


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
    args: argparse.Namespace, totals: dict[str, int],
) -> bool:
    """Seed one round type within an open session. Returns True if Groq quota was hit."""
    is_noncoding = _is_llm_only(target_type)  # LLM-only resume/printing (open, build, mcq)
    if target_type == MCQ_ROUND_TYPE:
        slots = _collect_mcq_slots()
    elif target_type in NONCODING_ROUND_TYPES:
        slots = _collect_open_slots(company_ids, levels, target_type, shared=args.shared)
    else:
        slots = _collect_slots(company_ids, levels, shared=args.shared)
    if args.limit:
        slots = slots[: args.limit]
    targets = _build_targets(company_ids, levels, target_type, args.shared)
    # No per-type ceiling: the frequency-weighted per-slot targets already bound the total.
    # --cap is only a manual override (omitted or 0 = no cap).
    cap = float("inf") if (args.cap is None or args.cap <= 0) else args.cap
    cap_label = "∞" if cap == float("inf") else int(cap)
    print(f"\n=== type='{target_type}' | {len(slots)} slots | {_run_label(args, target_type)} | cap={cap_label}/scope ===")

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
        #   Open/build types: tags aren't a fixed pattern set, so fall back to a positional
        #     split of the (scope, difficulty) bucket — this slot owns the next `slot_target`
        #     questions, after the cumulative targets of the slots before it in the bucket.
        slot_target = _slot_target(slot, target_type, args, targets)
        if is_noncoding:
            offset = slot_pos.get((cid, difficulty), 0)
            slot_pos[(cid, difficulty)] = offset + slot_target
            have = 0 if args.dry_run else max(0, min(slot_target, by_difficulty.get(difficulty, 0) - offset))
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
    under-supply (GAP) and over-supply (OVER, a trim candidate). Open/build slots use the
    same weighted target on a positional bucket split (tags aren't a fixed set)."""
    grand_gaps = grand_over = grand_target = grand_banked = 0
    fill: list[str] = []
    over_types: list[str] = []
    print(f"Coverage report | types={types} | targets {_run_label(args)} | "
          f"scope={'shared pool' if args.shared else 'per-company'} (no LLM calls)")
    async with AsyncSessionLocal() as session:
        for target_type in types:
            is_noncoding = _is_llm_only(target_type)
            if target_type == MCQ_ROUND_TYPE:
                slots = _collect_mcq_slots()
            elif target_type in NONCODING_ROUND_TYPES:
                slots = _collect_open_slots(company_ids, levels, target_type, shared=args.shared)
            else:
                slots = _collect_slots(company_ids, levels, shared=args.shared)
            targets = _build_targets(company_ids, levels, target_type, args.shared)
            print(f"\n=== {target_type} | {len(slots)} slots ===")
            state: dict[str | None, tuple] = {}
            slot_pos: dict[tuple[str | None, str], int] = {}
            type_gaps = type_over = type_target = 0
            for slot in slots:
                cid = slot["company_id"]
                difficulty = slot["difficulty"]
                target = _slot_target(slot, target_type, args, targets)
                type_target += target
                if cid not in state:
                    state[cid] = await _existing_state(session, cid, target_type)
                _titles, by_difficulty, by_pattern = state[cid]
                if is_noncoding:
                    # Positional bucket split (cumulative target offset): can't exceed the
                    # bucket, so no OVER signal.
                    offset = slot_pos.get((cid, difficulty), 0)
                    slot_pos[(cid, difficulty)] = offset + target
                    banked = max(0, min(target, by_difficulty.get(difficulty, 0) - offset))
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
            # Actual banked rows for this (type) across scopes — the true "currently seeded"
            # count (sums every row of the type, even patterns/foci not in a current slot).
            type_banked = sum(sum(by_diff.values()) for _t, by_diff, _bp in state.values())
            grand_gaps += type_gaps
            grand_over += type_over
            grand_target += type_target
            grand_banked += type_banked
            print(f"  → {target_type}: seeded {type_banked}/{type_target} to-seed "
                  f"| {type_gaps} gap(s), {type_over} over-supplied")
            if type_gaps:
                scope = "--shared " if args.shared else (f"--company {args.company} " if args.company else "")
                lvl = f"--level {args.level} " if args.level and not args.shared else ""
                fill.append(f"  docker compose exec backend python -m app.scripts.seed_questions "
                            f"{scope}{lvl}--type {target_type}")
            if type_over:
                over_types.append(target_type)
    print(f"\nTotal: seeded {grand_banked}/{grand_target} to-seed across all types "
          f"| {grand_gaps} gap(s), {grand_over} over-supplied topic(s) (no LLM calls were made)")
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

    print(f"Seeding types={types} | provider=groq | fallback bank, targets "
          f"{_run_label(args)} | dry_run={args.dry_run}")

    totals = {"generated": 0, "inserted": 0, "skipped": 0, "failed": 0, "slots_skipped": 0}
    quota_hit = False

    async with AsyncSessionLocal() as session:
        for target_type in types:
            quota_hit = await _seed_type(session, target_type, company_ids, levels, args, totals)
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
    p.add_argument("--type", default="dsa",
                   choices=[*sorted(CODING_ROUND_TYPES | NONCODING_ROUND_TYPES | {MCQ_ROUND_TYPE}), "all"],
                   help="round type to seed: coding (dsa/oa), machine_coding (build spec), open "
                   "(system_design/behavioral/hiring_manager/hr), mcq (OA MCQ sections — global pool, "
                   "ignores --company/--level), or 'all' to seed every type present in the targeted "
                   "loop(s) (mcq is NOT included in 'all'; seed it explicitly with --type mcq)")
    p.add_argument("--per-slot", type=int, default=None,
                   help="OVERRIDE the per-slot target for ALL types with a flat count. Omit to use the "
                   "frequency-weighted fallback target in a per-type range (coding 2-6, others 1-3), "
                   "derived from how often each topic is asked across (company × level × round × focus).")
    p.add_argument("--cap", type=int, default=None,
                   help="optional HARD ceiling on questions per (scope, type); already-banked rows count "
                   "toward it. Omit (or pass 0) for no ceiling — the weighted per-topic targets already "
                   "bound the total. Pass a value to truncate a run early (e.g. for testing).")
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
