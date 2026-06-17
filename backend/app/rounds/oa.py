"""OA round logic — code execution & grading via Judge0.

The OA (online assessment) round is a timed Monaco editor with NO live AI:
  - "Run"    -> execute against the question's VISIBLE examples or custom stdin
                (feedback allowed — examples are public).
  - "Submit" -> grade against ALL stored test cases, including hidden ones, and
                produce a verdict + score. Hidden inputs/outputs are never
                returned to the client.

This module is pure logic over a QuestionBank row; the HTTP layer (routers/code.py)
owns ownership checks, persistence, and round completion.
"""
from app.db.models import QuestionBank
from app.services import judge0


def _verdict(total: int, passed: int, compile_error: bool) -> str:
    if compile_error:
        return "compile_error"
    if total and passed == total:
        return "accepted"
    if passed == 0:
        return "wrong_answer"
    return "partial"


async def grade_submission(question: QuestionBank, language: str, code: str) -> dict:
    """Run `code` against every stored test case and summarise the outcome.

    Returns a client-safe report: per-case index/pass/status/time only — NEVER the
    hidden stdin or expected output. `compile_output` (the candidate's own compiler
    error) is safe to surface and helps debugging.
    """
    test_cases = question.test_cases or []
    if not test_cases:
        raise ValueError("question has no test cases")

    results = await judge0.run_against_cases(code, language, test_cases)

    cases: list[dict] = []
    passed = 0
    compile_error = False
    compile_output = ""
    for i, res in enumerate(results):
        if res.compile_error:
            compile_error = True
            compile_output = res.compile_output
        ok = res.accepted
        if ok:
            passed += 1
        cases.append(
            {
                "index": i + 1,
                "passed": ok,
                "status": res.status,
                "time": res.time,
            }
        )

    total = len(results)
    return {
        "total": total,
        "passed": passed,
        "verdict": _verdict(total, passed, compile_error),
        "cases": cases,
        "compile_output": compile_output or None,
    }


def score_for(report: dict, max_score: float) -> float:
    """Proportional score: fraction of cases passed × max_score."""
    total = report.get("total", 0)
    if not total:
        return 0.0
    return round(report["passed"] / total * max_score, 2)


async def run_examples(question: QuestionBank, language: str, code: str) -> list[dict]:
    """Run against the question's visible examples. Example I/O is public, so we
    return inputs/expected/actual to power the candidate's "Run" feedback."""
    examples = [e for e in (question.examples or []) if e.get("input") is not None]
    if not examples:
        return []
    cases = [{"stdin": e["input"], "expected_output": e.get("output", "")} for e in examples]
    results = await judge0.run_against_cases(code, language, cases)
    return [
        {
            "input": e["input"],
            "expected": e.get("output", ""),
            "stdout": res.stdout,
            "stderr": res.stderr or res.compile_output,
            "status": res.status,
            "passed": res.accepted,
            "time": res.time,
        }
        for e, res in zip(examples, results)
    ]


async def run_stdin(language: str, code: str, stdin: str) -> dict:
    """Execute against arbitrary stdin (no grading) — the free-form "Run" path."""
    res = await judge0.run_code(code, language, stdin=stdin)
    return {
        "stdin": stdin,
        "stdout": res.stdout,
        "stderr": res.stderr or res.compile_output,
        "status": res.status,
        "time": res.time,
    }
