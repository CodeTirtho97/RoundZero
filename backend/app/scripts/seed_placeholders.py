"""Seed hand-written PLACEHOLDER questions for manual round testing.

Zero LLM, zero Judge0, zero Groq quota — just inserts a few correct, hand-authored
questions into the SHARED pool (company_id=NULL) so OA / DSA / System Design rounds have
something to serve for ANY company/level. All test-case outputs are hand-verified.

    python -m app.scripts.seed_placeholders           # insert (idempotent)
    python -m app.scripts.seed_placeholders --reset    # delete placeholders, then re-insert

To make rounds serve these instead of generating live (and spending quota), set
ROUND_PREFER_LIVE=false in backend/.env and restart the backend. Flip it back to true
(or unset) when you're done testing.
"""
import argparse
import asyncio
from datetime import datetime, timezone

from sqlalchemy import delete, select

from app.db.models import QuestionBank
from app.db.session import AsyncSessionLocal

# Insert each placeholder at every difficulty so it matches whatever a round asks for.
DIFFICULTIES = ["easy", "medium", "hard"]


# ── OA: Sum of a List ───────────────────────────────────────────────────────────
_SUM_REF = '''def solve(nums):
    return sum(nums)


import sys


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    print(solve(nums))


main()
'''

_SUM_STARTER = '''# Implement solve(nums) — return the sum of the list.
# Do not edit the driver below; it is how your code is tested.
def solve(nums):
    # TODO: return the sum of nums
    pass


import sys


# ===== Do not edit below this line =====
def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    print(solve(nums))


main()
'''

# ── DSA: Maximum Subarray Sum ────────────────────────────────────────────────────
_MAXSUB_REF = '''def max_subarray(nums):
    best = cur = nums[0]
    for x in nums[1:]:
        cur = max(x, cur + x)
        best = max(best, cur)
    return best


import sys


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    print(max_subarray(nums))


main()
'''

_MAXSUB_STARTER = '''# Implement max_subarray(nums) — return the largest sum of any contiguous non-empty subarray.
# Do not edit the driver below; it is how your code is tested.
def max_subarray(nums):
    # TODO: return the maximum contiguous subarray sum
    pass


import sys


# ===== Do not edit below this line =====
def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    print(max_subarray(nums))


main()
'''


_BASE_QUESTIONS = [
    {
        "type": "oa",
        "title": "Sum of a List",
        "description": (
            "You are given a list of integers.\n\n"
            "Input: the first line contains an integer n. The second line contains n "
            "space-separated integers.\n\n"
            "Output: print a single integer — the sum of all n integers."
        ),
        "constraints": "1 <= n <= 1000\n-1000000000 <= nums[i] <= 1000000000",
        "tags": ["placeholder", "arrays", "warmup"],
        "examples": [
            {"input": "3\n1 2 3", "output": "6", "explanation": "1 + 2 + 3 = 6"},
            {"input": "1\n-5", "output": "-5", "explanation": "a single element"},
        ],
        "starter_code": {"python": _SUM_STARTER},
        "reference_solution": {"language": "python", "code": _SUM_REF},
        "test_cases": [
            {"stdin": "3\n1 2 3", "expected_output": "6"},
            {"stdin": "1\n-5", "expected_output": "-5"},
            {"stdin": "5\n10 20 30 40 50", "expected_output": "150"},
            {"stdin": "2\n0 0", "expected_output": "0"},
            {"stdin": "4\n-1 -2 -3 -4", "expected_output": "-10"},
        ],
    },
    {
        "type": "dsa",
        "title": "Maximum Subarray Sum",
        "description": (
            "Given an array of integers, find the maximum sum of any contiguous, non-empty "
            "subarray.\n\n"
            "Input: the first line contains an integer n. The second line contains n "
            "space-separated integers.\n\n"
            "Output: print a single integer — the maximum contiguous subarray sum."
        ),
        "constraints": "1 <= n <= 100000\n-10000 <= nums[i] <= 10000",
        "tags": ["placeholder", "arrays", "kadane", "dynamic programming"],
        "examples": [
            {
                "input": "9\n-2 1 -3 4 -1 2 1 -5 4",
                "output": "6",
                "explanation": "the subarray [4, -1, 2, 1] sums to 6",
            },
            {
                "input": "5\n-1 -2 -3 -4 -5",
                "output": "-1",
                "explanation": "all negative — the best is the single largest element",
            },
        ],
        "starter_code": {"python": _MAXSUB_STARTER},
        "reference_solution": {"language": "python", "code": _MAXSUB_REF},
        "test_cases": [
            {"stdin": "9\n-2 1 -3 4 -1 2 1 -5 4", "expected_output": "6"},
            {"stdin": "1\n-5", "expected_output": "-5"},
            {"stdin": "4\n1 2 3 4", "expected_output": "10"},
            {"stdin": "5\n-1 -2 -3 -4 -5", "expected_output": "-1"},
            {"stdin": "3\n2 -1 2", "expected_output": "3"},
        ],
    },
    {
        "type": "system_design",
        "title": "Design a URL Shortener",
        "description": (
            "Design a URL shortening service like TinyURL or bit.ly. Walk me through the "
            "high-level architecture out loud: how you generate short codes, store the "
            "mappings, serve redirects, and scale to billions of URLs with heavy read "
            "traffic. Cover your data model, the read and write paths, and the key "
            "trade-offs you'd make."
        ),
        "constraints": (
            "Scale: ~100M new URLs/day, ~100:1 read:write ratio\n"
            "Redirects should be fast (low latency)\n"
            "Short, collision-free codes\n"
            "Think about: caching, database choice, key generation, analytics"
        ),
        "tags": ["placeholder", "system design", "scalability"],
        "examples": None,
        "starter_code": None,
        "reference_solution": None,
        "test_cases": None,
    },
]

_TITLES = [q["title"] for q in _BASE_QUESTIONS]


async def _exists(db, *, qtype: str, title: str, difficulty: str) -> bool:
    stmt = select(QuestionBank.id).where(
        QuestionBank.company_id.is_(None),
        QuestionBank.type == qtype,
        QuestionBank.title == title,
        QuestionBank.difficulty == difficulty,
    )
    return (await db.execute(stmt)).first() is not None


async def run(reset: bool) -> int:
    async with AsyncSessionLocal() as db:
        if reset:
            res = await db.execute(
                delete(QuestionBank).where(
                    QuestionBank.company_id.is_(None), QuestionBank.title.in_(_TITLES)
                )
            )
            print(f"reset: deleted {res.rowcount} existing placeholder row(s)")

        inserted = skipped = 0
        for base in _BASE_QUESTIONS:
            for difficulty in DIFFICULTIES:
                if await _exists(db, qtype=base["type"], title=base["title"], difficulty=difficulty):
                    skipped += 1
                    continue
                db.add(
                    QuestionBank(
                        company_id=None,  # shared pool — served to any company via the IS NULL fallback
                        type=base["type"],
                        difficulty=difficulty,
                        title=base["title"],
                        description=base["description"],
                        tags=base["tags"],
                        constraints=base["constraints"],
                        examples=base["examples"],
                        starter_code=base["starter_code"],
                        reference_solution=base["reference_solution"],
                        test_cases=base["test_cases"],
                        validated_at=datetime.now(timezone.utc),  # hand-verified
                    )
                )
                inserted += 1
                print(f"  + {base['type']:14} {difficulty:7} {base['title']}")
        await db.commit()

    print(f"\nDone. inserted={inserted} skipped={skipped}")
    print("Set ROUND_PREFER_LIVE=false in backend/.env and restart to serve these in rounds.")
    return 0


def main() -> None:
    p = argparse.ArgumentParser(description="Seed placeholder questions for manual round testing.")
    p.add_argument("--reset", action="store_true", help="delete existing placeholders before inserting")
    args = p.parse_args()
    raise SystemExit(asyncio.run(run(args.reset)))


if __name__ == "__main__":
    main()
