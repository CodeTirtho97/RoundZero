"""Question generator agent — pattern-based problem generation + Judge0 validation.

Pipeline (one slot = one company × level × difficulty × focus):

    1. Resolve the round `focus` to a DSA pattern (data/question_patterns.json).
    2. Ask Groq (JSON mode) to invent a NEW problem in that pattern at the
       requested difficulty, including a Python reference solution that reads
       stdin and writes stdout, plus deterministic test cases.
    3. Run the reference solution against every test case through Judge0.
       A question is only accepted if ALL cases pass — this proves the test
       cases match the solution and the problem is actually solvable.
    4. On failure, retry with the failure fed back into the prompt, up to
       QUESTION_GEN_MAX_ATTEMPTS.

The output dict is shaped to drop straight into the QuestionBank model.
"""
import json
import random
import re
from dataclasses import dataclass, field
from uuid import uuid4

from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

from app.config import settings
from app.data.loader import get_company, resolve_pattern
from app.llm.clients import get_groq_llm
from app.services import judge0

try:  # groq ships with langchain-groq; guard so the module imports even if absent
    from groq import BadRequestError as _GroqBadRequestError
    from groq import RateLimitError as _GroqRateLimitError
except ImportError:  # pragma: no cover
    _GroqBadRequestError = ()  # type: ignore[assignment]
    _GroqRateLimitError = ()  # type: ignore[assignment]


class QuotaExhaustedError(RuntimeError):
    """Groq returned 429 — daily/rate token budget is spent. Caller should stop."""

REFERENCE_LANGUAGE = "python"  # reference solutions are always Python (reliable stdin/stdout)

# Scenario framings sampled per problem so two questions on the SAME
# (company, difficulty, pattern) slot diverge — the candidate can't memorise a
# fixed pool. The pattern (and thus the skill tested) stays constant; only the
# story, names, and numbers change.
_SCENARIO_ANGLES = [
    "an abstract, purely mathematical framing with no real-world story",
    "a logistics / warehouse / inventory scenario",
    "a networking / packet-routing / bandwidth scenario",
    "a financial / transactions / billing scenario",
    "a gaming / leaderboard / tournament scenario",
    "a social-network / messaging / feed scenario",
    "a scheduling / calendar / resource-allocation scenario",
    "a text / document / log-processing scenario",
    "a map / grid / geo-spatial scenario",
    "a biology / genomics / sequence scenario",
    "a manufacturing / robotics / assembly-line scenario",
    "an e-commerce / catalog / pricing scenario",
]

_SIZE_BANDS = {
    "easy": ["small inputs (n up to ~10^3)", "tiny inputs that stress edge cases"],
    "medium": ["moderate inputs (n up to ~10^5)", "inputs up to ~10^4 with tight value ranges"],
    "hard": ["large inputs (n up to ~10^6)", "inputs up to ~10^5 with adversarial structure"],
}


@dataclass(frozen=True)
class _Variation:
    """Entropy chosen once per problem, held stable across validation retries."""

    angle: str
    size_hint: str
    nonce: str

    @classmethod
    def sample(cls, difficulty: str, rng: random.Random) -> "_Variation":
        bands = _SIZE_BANDS.get(difficulty, _SIZE_BANDS["medium"])
        return cls(
            angle=rng.choice(_SCENARIO_ANGLES),
            size_hint=rng.choice(bands),
            nonce=uuid4().hex[:8],
        )


# ── parsed LLM output ─────────────────────────────────────────────────────────


class _Example(BaseModel):
    input: str = ""
    output: str = ""
    explanation: str = ""


class _TestCase(BaseModel):
    stdin: str = ""
    expected_output: str = ""


def _as_text(value) -> str:
    """Coerce a JSON value into a plain string (LLMs emit lists/dicts for text fields)."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return "\n".join(_as_text(v) for v in value)
    if isinstance(value, dict):
        return "\n".join(f"{k}: {_as_text(v)}" for k, v in value.items())
    return str(value)


class GeneratedQuestion(BaseModel):
    """Validated shape of the LLM's JSON response."""

    title: str
    description: str
    constraints: str = ""
    examples: list[_Example] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    hints: dict[str, str] = Field(default_factory=dict)
    starter_code: dict[str, str] = Field(default_factory=dict)
    reference_solution_code: str
    test_cases: list[_TestCase]

    @model_validator(mode="before")
    @classmethod
    def _normalize(cls, data):
        """Absorb the key/type drift LLMs produce so near-correct output still validates."""
        if not isinstance(data, dict):
            return data
        d = dict(data)

        # reference solution: accept `reference_solution_code` | `reference_solution`
        # (str or {language, code}) | `solution`.
        if not d.get("reference_solution_code"):
            ref = d.get("reference_solution") or d.get("solution")
            if isinstance(ref, dict):
                d["reference_solution_code"] = ref.get("code", "")
            elif isinstance(ref, str):
                d["reference_solution_code"] = ref

        # text fields that models sometimes emit as lists/dicts
        if "constraints" in d:
            d["constraints"] = _as_text(d["constraints"])

        # tags: a comma string -> list
        if isinstance(d.get("tags"), str):
            d["tags"] = [t.strip() for t in d["tags"].split(",") if t.strip()]

        # hints: list -> level_n dict; coerce all values to str
        hints = d.get("hints")
        if isinstance(hints, list):
            d["hints"] = {f"level_{i + 1}": _as_text(h) for i, h in enumerate(hints)}
        elif isinstance(hints, dict):
            d["hints"] = {k: _as_text(v) for k, v in hints.items()}

        # starter_code: a bare string -> {python: code}; coerce values to str
        starter = d.get("starter_code")
        if isinstance(starter, str):
            d["starter_code"] = {REFERENCE_LANGUAGE: starter}
        elif isinstance(starter, dict):
            d["starter_code"] = {k: _as_text(v) for k, v in starter.items()}

        return d

    @field_validator("test_cases")
    @classmethod
    def _enough_cases(cls, v: list[_TestCase]) -> list[_TestCase]:
        if len(v) < settings.QUESTION_GEN_MIN_TEST_CASES:
            raise ValueError(
                f"need >= {settings.QUESTION_GEN_MIN_TEST_CASES} test cases, got {len(v)}"
            )
        return v


@dataclass
class GenerationResult:
    question: dict | None  # QuestionBank-ready payload, or None if generation failed
    attempts: int
    error: str | None = None
    failures: list[str] = field(default_factory=list)  # per-attempt diagnostics


# ── prompt ──────────────────────────────────────────────────────────────────

_SYSTEM = (
    "You are an expert technical interviewer who designs original coding problems "
    "for top-tier software engineering interviews. You output ONLY a single valid "
    "JSON object — no markdown, no prose, no code fences."
)

_DIFFICULTY_GUIDE = {
    "easy": "Solvable in ~15 minutes. One core idea, small input sizes.",
    "medium": "Solvable in ~25-35 minutes. Requires choosing the right data structure or a non-trivial insight; n up to ~10^5.",
    "hard": "Solvable in ~40 minutes by a strong candidate. Multiple steps or a clever optimisation; tight complexity expectations; n up to ~10^5-10^6.",
}

_JSON_SCHEMA = """Return JSON with EXACTLY these keys:
{
  "title": "short problem title (<= 80 chars)",
  "description": "full problem statement. MUST fully specify the input format (read from standard input) and the output format (write to standard output). Self-contained — a candidate must be able to solve it in any language from this text alone.",
  "constraints": "constraints on input sizes and value ranges as ONE plain-text JSON string; use \\n to separate lines, never raw markdown bullets",
  "examples": [{"input": "exact stdin", "output": "the CORRECT stdout for this input", "explanation": "1 sentence"}],
  "tags": ["pattern", "topic", "..."],
  "hints": {"level_1": "nudge", "level_2": "stronger hint", "level_3": "near-solution approach"},
  "starter_code": {"python": "def solve():\\n    # read input, print answer\\n    pass\\n\\nsolve()\\n"},
  "reference_solution_code": "COMPLETE Python 3 program that reads from stdin and prints to stdout. Must run as-is and produce exactly the expected_output for every test case.",
  "test_cases": [{"stdin": "input text matching the solution's input format"}]
}"""


def _build_prompt(
    *,
    company: dict,
    level_title: str,
    round_type: str,
    difficulty: str,
    pattern: dict,
    focus: str,
    variation: "_Variation",
    feedback: str | None,
) -> str:
    parts = [
        f"Design ONE original {difficulty} coding problem for a {round_type.upper()} interview round.",
        "",
        f"Company: {company['name']}",
        f"Role level: {level_title}",
        f"Company interview style: {company.get('interview_style', '')}",
        f"Company focus areas: {', '.join(company.get('focus_areas', []))}",
        "",
        f"Topic focus for THIS problem: {focus}",
        f"Algorithmic pattern: {pattern['label']} — {pattern['description']}",
        f"I/O format guidance: {pattern['io_hint']}",
        f"Difficulty calibration: {_DIFFICULTY_GUIDE.get(difficulty, _DIFFICULTY_GUIDE['medium'])}",
        "",
        "Variation directive (make this problem distinct from any other on the same topic):",
        f"- Scenario framing: {variation.angle}.",
        f"- Target input scale: {variation.size_hint}.",
        f"- Use fresh entity names and numbers; do NOT reuse canonical example values. (seed {variation.nonce})",
        "",
        "Hard requirements:",
        "- The problem must be NEW and unpredictable — not a copy of a well-known LeetCode/textbook problem (you may share the underlying pattern).",
        "- The reference solution MUST read all input from standard input and write only the answer to standard output.",
        "- Output must be deterministic: no randomness, no timestamps, stable ordering.",
        f"- Provide at least {settings.QUESTION_GEN_MIN_TEST_CASES} test cases. Each is just an stdin "
        "input string — you do NOT need to predict its output; a real runner derives the expected "
        "output from your reference solution.",
        "- CRITICAL: every test `stdin` MUST exactly match the input format your reference solution "
        "reads (same line count, same tokens), and the solution must run on it WITHOUT crashing. "
        "Cover edge cases (empty/min/max/boundary) — but only inputs your solution actually handles.",
        "- For the `examples`, DO give the correct `output` — these are shown to the candidate and are "
        "used to sanity-check that your reference solution matches the problem statement.",
        "- Flavour the scenario with the company's domain where natural, but keep it a pure algorithmic problem.",
        "",
        _JSON_SCHEMA,
    ]
    if feedback:
        parts += [
            "",
            "PREVIOUS ATTEMPT FAILED VALIDATION. The reference solution was executed against your "
            "inputs and something went wrong (it crashed, parsed input incorrectly, or contradicted "
            "your examples). Fix the SOLUTION and/or make the inputs match its expected format. "
            "Details:",
            feedback,
        ]
    return "\n".join(parts)


# ── parsing ───────────────────────────────────────────────────────────────────


def _extract_json(text: str) -> dict | None:
    cleaned = re.sub(r"```(?:json)?\s*|\s*```", "", text).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # Last resort: grab the outermost {...} span.
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except json.JSONDecodeError:
                return None
        return None


async def _invoke_llm(llm, system: str, prompt: str) -> str:
    """Call Groq and return the raw text.

    Groq's strict json_object mode raises a 400 (json_validate_failed) when the
    model emits malformed JSON, but it includes the attempted output in
    `failed_generation`. We salvage that string so a near-valid response can still
    be parsed/repaired downstream instead of crashing the run.
    """
    try:
        response = await llm.ainvoke([("system", system), ("human", prompt)])
        return response.content if isinstance(response.content, str) else str(response.content)
    except _GroqRateLimitError as e:  # type: ignore[misc]
        raise QuotaExhaustedError(str(e)) from e
    except _GroqBadRequestError as e:  # type: ignore[misc]
        body = getattr(e, "body", None)
        if isinstance(body, dict):
            failed = (body.get("error") or {}).get("failed_generation")
            if failed:
                return failed
        raise


# ── validation ──────────────────────────────────────────────────────────────


def _normalize_output(text: str) -> str:
    """Trim trailing whitespace per line and drop trailing blank lines.

    Mirrors how Judge0 (and most online judges) compare output, so the values we
    store match what a candidate's submission will be graded against later.
    """
    return "\n".join(line.rstrip() for line in text.splitlines()).rstrip("\n")


async def validate_question(q: GeneratedQuestion) -> tuple[bool, str]:
    """Validate by EXECUTION, deriving expected outputs from the reference solution.

    We do not trust the model's predicted `expected_output` — LLMs are unreliable
    at hand-simulating their own code. Instead:

      1. Run the reference solution on every test stdin (and every example input)
         with NO expected_output, so Judge0 reports clean-run vs error.
      2. Reject if the solution fails to compile or crashes on any input
         (NZEC/runtime error/TLE) — that means a buggy solution or inputs that
         don't match its own format. Retry-worthy.
      3. Otherwise the captured stdout BECOMES the authoritative expected_output.
         We write it back into the test cases (and examples).
      4. Lenient correctness guard: where the model provided an example output,
         compare it to the executed result. If the model gave multiple example
         outputs and NONE match, the solution likely doesn't implement the stated
         problem — reject and retry.

    Mutates `q.test_cases[*].expected_output` and `q.examples[*].output` in place.
    """
    n_tests = len(q.test_cases)
    # Examples with a non-empty input become extra probes for the correctness guard.
    example_idx = [i for i, e in enumerate(q.examples) if e.input.strip()]
    probes = (
        [{"stdin": c.stdin} for c in q.test_cases]
        + [{"stdin": q.examples[i].input} for i in example_idx]
    )

    results = await judge0.run_against_cases(q.reference_solution_code, REFERENCE_LANGUAGE, probes)

    for i, res in enumerate(results):
        if res.compile_error:
            return False, f"Reference solution failed to compile:\n{res.compile_output.strip()[:500]}"
        if not res.accepted:
            origin = f"test case #{i + 1}" if i < n_tests else f"example #{i - n_tests + 1}"
            stdin = probes[i]["stdin"]
            detail = (
                f"Reference solution crashed on {origin} ({res.status}). Either the "
                f"solution is buggy or the input doesn't match the format it reads.\n"
                f"stdin: {stdin!r}\n"
            )
            if res.stderr.strip():
                detail += f"stderr: {res.stderr.strip()[:300]}"
            return False, detail

    test_results = results[:n_tests]
    example_results = results[n_tests:]

    # Derive authoritative outputs for the test cases.
    derived = [_normalize_output(r.stdout) for r in test_results]
    if all(d == "" for d in derived):
        return False, "Reference solution produced empty output on every test case."

    # Lenient correctness guard against the model's stated example outputs.
    claimed = [
        (i, _normalize_output(q.examples[i].output))
        for i in example_idx
        if q.examples[i].output.strip()
    ]
    if len(claimed) >= 2:
        matches = sum(
            1
            for (ex_i, claimed_out), res in zip(claimed, example_results)
            if _normalize_output(res.stdout) == claimed_out
        )
        if matches == 0:
            return False, (
                "Reference solution output disagrees with every stated example — the "
                "solution probably does not implement the problem as described. "
                f"Example 1 stdin: {q.examples[example_idx[0]].input!r}, "
                f"claimed: {claimed[0][1]!r}, "
                f"actual: {_normalize_output(example_results[0].stdout)!r}"
            )

    # Write back the executed truth.
    for c, out in zip(q.test_cases, derived):
        c.expected_output = out
    for pos, ex_i in enumerate(example_idx):
        q.examples[ex_i].output = _normalize_output(example_results[pos].stdout)

    return True, f"Derived {len(derived)} test cases by execution."


def _to_payload(
    q: GeneratedQuestion, *, company_id: str, round_type: str, difficulty: str
) -> dict:
    """Shape a validated question into QuestionBank column values."""
    from datetime import datetime, timezone

    starter = dict(q.starter_code)
    starter.setdefault(REFERENCE_LANGUAGE, "")
    return {
        "company_id": company_id,
        "type": round_type,
        "difficulty": difficulty,
        "title": q.title.strip()[:255],
        "description": q.description.strip(),
        "tags": q.tags,
        "hints": q.hints or None,
        "constraints": q.constraints.strip() or None,
        "examples": [e.model_dump() for e in q.examples] or None,
        "starter_code": starter,
        "reference_solution": {"language": REFERENCE_LANGUAGE, "code": q.reference_solution_code},
        "test_cases": [c.model_dump() for c in q.test_cases],
        "validated_at": datetime.now(timezone.utc),
    }


# ── public API ────────────────────────────────────────────────────────────────


async def generate_question(
    *,
    company_id: str,
    level: str,
    round_type: str,
    difficulty: str,
    focus: str | list[str],
    seed: int | None = None,
) -> GenerationResult:
    """Generate one validated question for a (company, level, difficulty, focus) slot.

    `focus` may be a single topic or a list — if a list, one is chosen at random,
    so the live round-start path gets topic-level variety on top of scenario-level
    variety. Pass `seed` only for reproducible tests; production leaves it None so
    every call is fresh.

    Returns a GenerationResult; `question` is a QuestionBank-ready dict on success,
    or None with `error`/`failures` populated when all attempts are exhausted.
    """
    company = get_company(company_id)
    if not company:
        return GenerationResult(question=None, attempts=0, error=f"unknown company '{company_id}'")
    level_cfg = company["levels"].get(level)
    if not level_cfg:
        return GenerationResult(
            question=None, attempts=0, error=f"unknown level '{level}' for {company_id}"
        )

    rng = random.Random(seed)
    chosen_focus = rng.choice(focus) if isinstance(focus, list) and focus else (
        focus if isinstance(focus, str) else ""
    )
    pattern = resolve_pattern(chosen_focus)
    # Entropy is fixed once per problem so the validation-retry loop keeps fixing
    # the SAME problem rather than rolling a new one each attempt.
    variation = _Variation.sample(difficulty, rng)
    llm = get_groq_llm(temperature=settings.GENERATION_TEMPERATURE, json_mode=True)

    failures: list[str] = []
    feedback: str | None = None

    for attempt in range(1, settings.QUESTION_GEN_MAX_ATTEMPTS + 1):
        prompt = _build_prompt(
            company=company,
            level_title=level_cfg["title"],
            round_type=round_type,
            difficulty=difficulty,
            pattern=pattern,
            focus=chosen_focus,
            variation=variation,
            feedback=feedback,
        )
        try:
            raw = await _invoke_llm(llm, _SYSTEM, prompt)
        except _GroqBadRequestError:  # type: ignore[misc]
            feedback = (
                "Your previous output was not valid JSON. Return ONLY a single JSON "
                "object with every value as a properly quoted JSON string — no markdown, "
                "no bullet lists outside strings."
            )
            failures.append(f"attempt {attempt}: groq json_validate_failed")
            continue

        data = _extract_json(raw)
        if data is None:
            feedback = "Your previous output was not valid JSON. Return ONLY a JSON object."
            failures.append(f"attempt {attempt}: unparseable JSON")
            continue

        try:
            question = GeneratedQuestion(**data)
        except ValidationError as e:
            feedback = f"Your JSON was missing/invalid fields: {e.errors()[:3]}"
            failures.append(f"attempt {attempt}: schema validation failed")
            continue

        try:
            ok, diagnostics = await validate_question(question)
        except judge0.Judge0Error as e:
            # Infra problem, not the model's fault — abort the slot, don't burn attempts.
            return GenerationResult(
                question=None, attempts=attempt, error=f"Judge0 error: {e}", failures=failures
            )

        if ok:
            payload = _to_payload(
                question, company_id=company_id, round_type=round_type, difficulty=difficulty
            )
            return GenerationResult(question=payload, attempts=attempt, failures=failures)

        feedback = diagnostics
        failures.append(f"attempt {attempt}: {diagnostics.splitlines()[0]}")

    return GenerationResult(
        question=None,
        attempts=settings.QUESTION_GEN_MAX_ATTEMPTS,
        error="exhausted attempts without a validated question",
        failures=failures,
    )
