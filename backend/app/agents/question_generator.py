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
from app.data.loader import get_company, resolve_mcq_topic, resolve_pattern
from app.llm.clients import get_generation_llm
from app.services import judge0

try:  # groq ships with langchain-groq; guard so the module imports even if absent
    from groq import BadRequestError as _GroqBadRequestError
    from groq import RateLimitError as _GroqRateLimitError
except ImportError:  # pragma: no cover
    _GroqBadRequestError = ()  # type: ignore[assignment]
    _GroqRateLimitError = ()  # type: ignore[assignment]


class QuotaExhaustedError(RuntimeError):
    """The LLM provider returned 429 — daily/rate budget is spent. Caller should stop.
    Raised for Groq and (via _invoke_llm's generic mapping) Gemini quota errors alike."""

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

# What makes an OA problem different from a live DSA problem. OA is auto-graded with no
# interviewer; DSA is a live, discussed problem. This shapes the FLAVOUR of the problem.
_ROUND_STYLE = {
    "oa": (
        "This is an ONLINE ASSESSMENT: auto-graded against hidden tests with NO interviewer. "
        "Make it crisp and fully self-contained — unambiguous input/output, exactly one correct "
        "answer, no clarification needed. Keep the input format simple and machine-parseable, and "
        "make the statement explicit about formatting (separators, ordering, edge outputs). Lean "
        "hard into edge cases (empty, single element, min/max bounds, ties, duplicates) since "
        "correctness on hidden cases is the whole game."
    ),
    "dsa": (
        "This is a LIVE CODING interview: an interviewer watches and probes the candidate's "
        "approach. Favour a problem with genuine DEPTH to discuss — an obvious brute-force PLUS a "
        "meaningfully better solution, real time/space trade-offs to reason about, and natural "
        "follow-up angles (optimise, handle a new constraint, analyse complexity). Keep the "
        "input/output deliberately simple so the focus stays on the approach, not on parsing."
    ),
}

_JSON_SCHEMA = """Return JSON with EXACTLY these keys:
{
  "title": "short problem title (<= 80 chars)",
  "description": "full problem statement. MUST fully specify the input format (read from standard input) and the output format (write to standard output). Self-contained — a candidate must be able to solve it in any language from this text alone.",
  "constraints": "constraints on input sizes and value ranges as ONE plain-text JSON string; use \\n to separate lines, never raw markdown bullets",
  "examples": [{"input": "exact stdin (small, valid for your solution)", "explanation": "1 sentence on what this case illustrates — do NOT state the output; the runner derives it from your code"}],
  "tags": ["pattern", "topic", "..."],
  "function_name": "the snake_case function the candidate implements, e.g. count_pairs",
  "starter_code": {
    "python": "function stub (empty body) + fixed stdin->call->print driver, with comments (see FUNCTION CONTRACT)",
    "javascript": "same contract, idiomatic Node.js",
    "java": "same contract, idiomatic Java (public class Main)",
    "cpp": "same contract, idiomatic C++17",
    "go": "same contract, idiomatic Go (package main)"
  },
  "reference_solution_code": "COMPLETE Python 3 program: the IMPLEMENTED function (same name/signature as the python starter) + the SAME driver. Runs as-is, reads stdin, prints stdout, matches every example.",
  "test_cases": [{"stdin": "input text matching the solution's input format"}]
}"""


# Context used when seeding the SHARED pool (company_id=None): a neutral, top-tier framing
# so one generated question is reusable across every company's matching (type, difficulty)
# slot. Patterns like "two pointers / medium" are not really company-specific, so seeding
# them once here instead of per-company is the big token saver.
_GENERIC_COMPANY = {
    "name": "a top-tier software company",
    "interview_style": "rigorous and fundamentals-first; values clean problem solving and clear communication",
    "focus_areas": ["data structures", "algorithms", "problem solving"],
}

_GENERIC_LEVEL_TITLES = {
    "sde1": "Software Engineer (entry level)",
    "sde2": "Software Engineer (mid level)",
    "sde3": "Senior Software Engineer",
}


def _generic_level_title(level: str) -> str:
    return _GENERIC_LEVEL_TITLES.get(level, "Software Engineer")


def _resolve_company_context(company_id: str | None, level: str):
    """Return (company_dict, level_cfg, error). company_id=None -> the generic shared context."""
    if company_id is None:
        return _GENERIC_COMPANY, {"title": _generic_level_title(level)}, None
    company = get_company(company_id)
    if not company:
        return None, None, f"unknown company '{company_id}'"
    level_cfg = company["levels"].get(level)
    if not level_cfg:
        return None, None, f"unknown level '{level}' for {company_id}"
    return company, level_cfg, None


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
        f"Round style: {_ROUND_STYLE.get(round_type, _ROUND_STYLE['dsa'])}",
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
        "- FUNCTION CONTRACT (important): choose ONE function named by `function_name` whose parameters "
        "are the PARSED input (e.g. an int and a list[int]), NOT raw stdin, and which RETURNS the answer. "
        "The candidate implements ONLY this function. For EVERY language in `starter_code`, produce in "
        "order: (1) a top comment 'Implement <function_name>(...). Do not change its signature, and do "
        "not edit the driver below — it is how your code is tested.'; (2) the function with an EMPTY "
        "body / TODO and NO solution; (3) a comment line '===== Do not edit below this line =====' then "
        "a driver that reads stdin, parses it into the function's arguments, calls the function, and "
        "prints the result in the exact required output format. The PYTHON starter MUST equal your "
        "reference_solution_code with ONLY the function body replaced by the TODO (identical signature "
        "and driver). The other languages' drivers must read the same stdin format and print the same "
        "output format.",
        f"- Provide at least {settings.QUESTION_GEN_MIN_TEST_CASES} test cases. Each is just an stdin "
        "input string — you do NOT need to predict its output; a real runner derives the expected "
        "output from your reference solution.",
        "- CRITICAL: every test `stdin` MUST exactly match the input format your reference solution "
        "reads (same line count, same tokens), and the solution must run on it WITHOUT crashing. "
        "Cover edge cases (empty/min/max/boundary) — but only inputs your solution actually handles.",
        "- EXAMPLES: provide 2-3 SMALL example inputs that exercise the core idea (include one edge "
        "case). Give ONLY the `input` (and a 1-sentence `explanation`) — do NOT provide outputs. The "
        "runner executes your reference_solution_code to derive the authoritative output for each, so "
        "guessing outputs is unnecessary and ignored. Just ensure every example `input` is valid for "
        "the exact stdin format your solution reads.",
        "- Flavour the scenario with the company's domain where natural, but keep it a pure algorithmic problem.",
        "",
        _JSON_SCHEMA,
    ]
    if feedback:
        parts += [
            "",
            "PREVIOUS ATTEMPT FAILED VALIDATION. The reference solution was executed against your "
            "inputs and something went wrong (it failed to compile, crashed, parsed input "
            "incorrectly, or produced no output). Fix the SOLUTION and/or make every input match the "
            "exact stdin format it reads. Details:",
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
    except Exception as e:
        # Safety net for when the typed Groq exceptions aren't importable (the groq
        # package's optional import guard): normalise any rate-limit / quota-shaped error
        # to QuotaExhaustedError so the seeder's wait-or-stop handling applies. Anything
        # else propagates unchanged.
        msg = str(e).lower()
        if any(s in msg for s in ("429", "resource_exhausted", "resourceexhausted",
                                  "quota", "rate limit", "ratelimit", "too many requests")):
            raise QuotaExhaustedError(str(e)) from e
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

    The model is never asked for example/test outputs — we treat the reference
    solution as the single source of truth and derive every output by running it:

      1. Run the reference solution on every test stdin (and every example input)
         with NO expected_output, so Judge0 reports clean-run vs error.
      2. Reject (retry-worthy) only if the solution fails to compile, crashes on any
         input (NZEC/runtime error/TLE), or produces empty output everywhere — i.e.
         a genuinely broken solution or inputs that don't match its own format.
      3. Otherwise the captured stdout BECOMES the authoritative expected_output,
         written back into the test cases and examples.

    Because outputs are derived (never claimed), there is no "model said X but code
    prints Y" failure mode — that class of rejection (the old token sink) is gone,
    so a question fails only when the solution genuinely does not run.

    Mutates `q.test_cases[*].expected_output` and `q.examples[*].output` in place.
    """
    n_tests = len(q.test_cases)
    # Examples with a non-empty input are probed too, so we can derive their outputs.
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

    # Write back the executed truth as the single source of output. We never asked the
    # model for outputs, so there is nothing to contradict — the reference solution
    # defines the correct output and we derive it here. This is what keeps the retry
    # loop (and token cost) low: a question is rejected only when the solution genuinely
    # fails to run, not when the model mislabels an output.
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
    company, level_cfg, err = _resolve_company_context(company_id, level)
    if err:
        return GenerationResult(question=None, attempts=0, error=err)

    rng = random.Random(seed)
    chosen_focus = rng.choice(focus) if isinstance(focus, list) and focus else (
        focus if isinstance(focus, str) else ""
    )
    pattern = resolve_pattern(chosen_focus)
    # Entropy is fixed once per problem so the validation-retry loop keeps fixing
    # the SAME problem rather than rolling a new one each attempt.
    variation = _Variation.sample(difficulty, rng)
    llm = get_generation_llm(temperature=settings.GENERATION_TEMPERATURE, json_mode=True)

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


# ── open-ended (non-coding) generation ─────────────────────────────────────────
# System design + conversational rounds. No code, no Judge0 — just an LLM-written prompt
# stored as a bank FALLBACK so those rounds aren't a static shell once their agents ship.
# (technical_resume is intentionally NOT here — it's resume-specific, generated live.)

OPEN_ROUND_TYPES = {"system_design", "behavioral", "hiring_manager", "hr"}

_OPEN_SYSTEM = (
    "You design realistic, original interview PROMPTS for top-tier software companies. "
    "You output ONLY a single valid JSON object — no markdown, no prose, no code fences."
)

_OPEN_GUIDE = {
    "system_design": (
        "a SYSTEM DESIGN task: an open-ended 'design ...' problem scaled to the company's domain. "
        "The candidate sketches an architecture aloud and defends trade-offs."
    ),
    "behavioral": (
        "a BEHAVIORAL / values question answered STAR-style, tied to the company's culture and the "
        "focus area."
    ),
    "hiring_manager": (
        "a HIRING MANAGER question about role fit, motivation, and the impact of past work."
    ),
    "hr": "an HR question about role logistics, compensation expectations, and culture fit.",
}

# Per-round-type framing angles sampled once per prompt so two questions on the SAME
# (company, difficulty, focus) slot diverge in intent and wording instead of collapsing
# to the same generic question (and the same dedup-colliding title). This is the open-round
# analogue of the coding generator's _SCENARIO_ANGLES.
_OPEN_ANGLES = {
    "hr": [
        "frame it around a concrete logistics wrinkle (a competing offer, a counteroffer, an unusual notice period)",
        "tactfully probe a potential concern (an employment gap, frequent job changes, a title/level mismatch)",
        "pose a specific hypothetical (relocation to a named office, a hybrid or on-call expectation, a start-date crunch)",
        "open warmly to build rapport, then ease into the logistics",
        "be direct and screening-oriented, surfacing a possible deal-breaker early",
        "center it on how the candidate weighs an offer (comp vs growth vs team vs mission)",
    ],
    "hiring_manager": [
        "dig into the measurable IMPACT of one specific past project the candidate owned",
        "probe genuine motivation for THIS exact team/product, not the company in general",
        "explore how they operate under ambiguity or with an underspecified problem",
        "surface a time they disagreed with a senior stakeholder and how it resolved",
        "ask what's missing in their current role / why they're looking to move",
        "test how they prioritise and make trade-offs under real constraints",
        "explore a failure or a decision they would make differently now",
    ],
    "behavioral": [
        "a conflict with a teammate or cross-functional partner",
        "a failure or mistake and what they took from it",
        "leadership or influence without formal authority",
        "delivering under a tight deadline or shifting requirements",
        "going beyond their role and showing ownership",
        "receiving and acting on critical feedback",
    ],
    "system_design": [
        "emphasise read-heavy scale and caching / CDN trade-offs",
        "emphasise write-heavy ingestion and consistency trade-offs",
        "center it on a real-time / low-latency path",
        "center it on data modelling and the storage-engine choice",
        "build it around a specific scaling bottleneck and how to shard around it",
        "emphasise fault tolerance, replication, and graceful degradation",
        "emphasise multi-region / geo-distribution and data locality",
        "emphasise cost / efficiency trade-offs at scale",
    ],
}

_OPEN_SCHEMA = """Return JSON with EXACTLY these keys:
{
  "title": "short title (<= 80 chars)",
  "description": "the exact prompt the interviewer says aloud (2-5 sentences, self-contained, conversational)",
  "constraints": "for system_design ONLY: key requirements/scale to consider, as \\n-separated lines; otherwise an empty string",
  "tags": ["topic", "..."]
}"""

# Prompt-only (non-executable) generation, shared by the open conversational rounds and the
# machine-coding specs: no Judge0, just parse + sanity-check the JSON — with a small retry so a
# single malformed response doesn't waste the slot (cheap: no validation cost on these types).
_OPEN_MAX_ATTEMPTS = 2


async def _generate_prompt_only(
    *, llm, system: str, prompt: str, company_id: str, round_type: str, difficulty: str,
) -> GenerationResult:
    """Generate one non-executable question (open prompt or machine-coding spec) with a small
    JSON retry. QuotaExhaustedError propagates so the seeder / live path can stop or fall back."""
    from datetime import datetime, timezone

    error = "no attempts made"
    for attempt in range(1, _OPEN_MAX_ATTEMPTS + 1):
        try:
            raw = await _invoke_llm(llm, system, prompt)
        except _GroqBadRequestError:  # type: ignore[misc]
            error = "groq json_validate_failed"
            continue
        data = _extract_json(raw)
        if not data or not data.get("title") or not data.get("description"):
            error = "unparseable or incomplete JSON"
            continue
        payload = {
            "company_id": company_id,
            "type": round_type,
            "difficulty": difficulty,
            "title": str(data["title"]).strip()[:255],
            "description": _as_text(data["description"]).strip(),
            "tags": data.get("tags") if isinstance(data.get("tags"), list) else [],
            "constraints": (_as_text(data.get("constraints", "")).strip() or None),
            "examples": None,
            "starter_code": None,
            "reference_solution": None,
            "test_cases": None,
            "validated_at": datetime.now(timezone.utc),
        }
        return GenerationResult(question=payload, attempts=attempt)
    return GenerationResult(question=None, attempts=_OPEN_MAX_ATTEMPTS, error=error)


async def generate_open_question(
    *,
    company_id: str,
    level: str,
    round_type: str,
    difficulty: str,
    focus: str | list[str],
    seed: int | None = None,
) -> GenerationResult:
    """Generate ONE non-coding interview prompt (system design / behavioral / HM / HR).

    There's nothing to execute, so there's no Judge0/derive-by-execution step — we just
    sanity-check the JSON. Cheaper + faster than coding generation. Lets QuotaExhaustedError
    propagate so the seeder can stop cleanly.
    """
    company, level_cfg, err = _resolve_company_context(company_id, level)
    if err:
        return GenerationResult(question=None, attempts=0, error=err)

    rng = random.Random(seed)
    chosen_focus = (
        rng.choice(focus) if isinstance(focus, list) and focus else (focus if isinstance(focus, str) else "")
    )
    nonce = uuid4().hex[:8]
    angles = _OPEN_ANGLES.get(round_type)
    angle = rng.choice(angles) if angles else ""

    prompt = "\n".join(
        [
            f"Design ONE original {difficulty} prompt for a {round_type.upper()} interview round: "
            f"{_OPEN_GUIDE.get(round_type, 'an interview question')}",
            "",
            f"Company: {company['name']}",
            f"Role level: {level_cfg['title']}",
            f"Company interview style: {company.get('interview_style', '')}",
            f"Company focus areas: {', '.join(company.get('focus_areas', []))}",
            f"Topic focus for THIS prompt: {chosen_focus}",
            "",
            "Requirements:",
            "- Specific to the company's domain and realistic for the level.",
            f"- NEW and not a generic textbook question; vary the scenario and names. (seed {nonce})",
            *( [f"- Distinct-framing directive for THIS prompt: {angle}."] if angle else [] ),
            *( ["- Anchor it in a CONCRETE system to design: if the focus already names a domain, use "
                "that; otherwise pick a realistic product for the company — never an abstract discussion "
                "of the concept in isolation."] if round_type == "system_design" else [] ),
            "- Give it a SPECIFIC, distinctive title that reflects this exact framing — NOT a generic "
            "category label like 'Compensation Expectations', 'Culture Fit', or 'Career Goals'. Two "
            "prompts on the same topic MUST have clearly different titles.",
            "- Answerable in conversation; do NOT require writing code.",
            "",
            _OPEN_SCHEMA,
        ]
    )

    llm = get_generation_llm(temperature=settings.GENERATION_TEMPERATURE, json_mode=True, model=settings.GROQ_MODEL)
    return await _generate_prompt_only(
        llm=llm, system=_OPEN_SYSTEM, prompt=prompt,
        company_id=company_id, round_type=round_type, difficulty=difficulty,
    )


# ── machine-coding generation ──────────────────────────────────────────────────
# A timed BUILD task (90-120 min), not a single-function problem and not a spoken
# prompt. LLM-only (no Judge0 — there are no unit tests, the candidate ships a working
# program). The acceptance criteria live in `constraints` so the round UI can show them
# and the post-submission review agent can grade correctness against real requirements.

_MC_SYSTEM = (
    "You design realistic, original MACHINE CODING build tasks for top-tier software company "
    "interviews — the kind a candidate implements end to end in 90-120 minutes. You output ONLY a "
    "single valid JSON object — no markdown, no prose, no code fences."
)

_MC_SCHEMA = """Return JSON with EXACTLY these keys:
{
  "title": "short title (<= 80 chars)",
  "description": "the build task the candidate reads: the scenario and what to build, in 3-6 sentences. Self-contained and unambiguous. Do NOT prescribe a language.",
  "constraints": "the requirements and ACCEPTANCE CRITERIA, as \\n-separated lines: the core operations/APIs to implement, key entities, important edge cases, and what a complete solution must demonstrate (clean design, extensibility). 6-10 concrete lines.",
  "tags": ["topic", "..."]
}"""

# Concrete systems to build, sampled once per task so machine-coding tasks vary instead of
# clustering on the same few canonical builds. The focus is OFTEN an engineering quality
# (SOLID, OOP, testability) rather than a system, so this supplies the WHAT; when the focus
# already names a concrete system, that takes precedence (see the prompt).
_MC_SYSTEMS = [
    "an in-memory key-value store with TTL / expiry",
    "an LRU / LFU cache library",
    "a token-bucket / sliding-window rate limiter",
    "a parking-lot / slot-allocation system",
    "a booking / reservation engine with conflict detection",
    "a job scheduler / task queue with retries and backoff",
    "a Splitwise-style expense-sharing ledger",
    "an elevator / lift control system",
    "a vending-machine / inventory state machine",
    "a text command parser / mini calculator interpreter",
    "a pub/sub event bus with topic routing",
    "a logging framework with pluggable sinks and levels",
    "a board-game engine (snakes & ladders / tic-tac-toe)",
    "an in-memory file system / path resolver",
    "a notification dispatcher with channel routing and retries",
    "an online-auction / bidding system",
    "an in-memory URL-shortener service",
    "a deck-of-cards / card-game engine",
    "a meeting-room scheduler with availability queries",
    "a config store with change subscriptions",
]


async def generate_machine_coding_question(
    *,
    company_id: str,
    level: str,
    round_type: str,
    difficulty: str,
    focus: str | list[str],
    seed: int | None = None,
) -> GenerationResult:
    """Generate ONE machine-coding build spec (description + acceptance criteria).

    No Judge0/derive-by-execution — there's nothing to execute, just a sanity-check of the
    JSON. Lets QuotaExhaustedError propagate so the seeder can stop cleanly.
    """
    company, level_cfg, err = _resolve_company_context(company_id, level)
    if err:
        return GenerationResult(question=None, attempts=0, error=err)

    rng = random.Random(seed)
    chosen_focus = (
        rng.choice(focus) if isinstance(focus, list) and focus else (focus if isinstance(focus, str) else "")
    )
    nonce = uuid4().hex[:8]
    system_angle = rng.choice(_MC_SYSTEMS)

    prompt = "\n".join(
        [
            f"Design ONE original {difficulty} MACHINE CODING build task for a 90-120 minute round.",
            "",
            f"Company: {company['name']}",
            f"Role level: {level_cfg['title']}",
            f"Company interview style: {company.get('interview_style', '')}",
            f"Company focus areas: {', '.join(company.get('focus_areas', []))}",
            f"Topic focus for THIS task: {chosen_focus}",
            "",
            "Requirements:",
            "- Build a single self-contained system — not a single algorithm and not a "
            "distributed-systems design.",
            "- Anchor it in a CONCRETE system: if the topic focus above already names one, build that; "
            f"otherwise build {system_angle}. Reshape it with fresh entities and rules so it is not the "
            "textbook version.",
            "- Buildable from scratch in the time limit, with clear, gradable acceptance criteria.",
            "- Reward clean OOP/abstractions and extensibility appropriate to the level.",
            f"- NEW and not a generic textbook task; vary the scenario and names. (seed {nonce})",
            "- Give it a SPECIFIC, distinctive title naming THIS system/scenario — not a bare generic "
            "label like 'Rate Limiter' or 'Parking Lot'. Two tasks MUST have clearly different titles.",
            "",
            _MC_SCHEMA,
        ]
    )

    llm = get_generation_llm(temperature=settings.GENERATION_TEMPERATURE, json_mode=True, model=settings.GROQ_MODEL)
    return await _generate_prompt_only(
        llm=llm, system=_MC_SYSTEM, prompt=prompt,
        company_id=company_id, round_type=round_type, difficulty=difficulty,
    )


# ── MCQ generation ──────────────────────────────────────────────────────────────
# Multiple-choice questions for OA MCQ sections (Goldman/Flipkart/Swiggy/Amazon-style): CS
# fundamentals, predict-the-output, and aptitude/reasoning. LLM-only (no Judge0) — the single
# correct option + an explanation are produced and sanity-checked. Seeded company-agnostic (CS
# fundamentals are universal), keyed by MCQ topic (data/mcq_topics.json) rather than a coding
# pattern. See scripts/seed_questions.

MCQ_ROUND_TYPE = "mcq"

_MCQ_SYSTEM = (
    "You write rigorous multiple-choice questions for software-engineering ONLINE ASSESSMENTS. "
    "Exactly ONE option is correct; the distractors are plausible but clearly wrong on inspection. "
    "You output ONLY a single valid JSON object — no markdown, no prose, no code fences."
)

_MCQ_DIFFICULTY_GUIDE = {
    "easy": "Direct recall or a one-step application of a single concept; clear to anyone who knows the topic.",
    "medium": "Requires applying a concept or tracing a short snippet; distractors reflect common misconceptions.",
    "hard": "Subtle distinctions or multi-step reasoning / tricky edge behaviour; even strong candidates must think.",
}

_MCQ_SCHEMA = """Return JSON with EXACTLY these keys:
{
  "question": "the full question stem. If it involves code, include the snippet inline (use \\n for newlines) and name the language.",
  "options": ["four distinct answer options as plain strings — no 'A)'/'B)' prefixes, no 'all/none of the above'"],
  "correct_index": 0,
  "explanation": "1-3 sentences on why the correct option is right (and, if useful, why a tempting distractor is wrong)"
}"""


class _GeneratedMCQ(BaseModel):
    """Validated shape of the LLM's MCQ JSON response."""

    question: str
    options: list[str]
    correct_index: int
    explanation: str = ""

    @model_validator(mode="before")
    @classmethod
    def _normalize(cls, data):
        if not isinstance(data, dict):
            return data
        d = dict(data)
        d["question"] = _as_text(d.get("question") or d.get("stem") or d.get("prompt"))
        if isinstance(d.get("options"), list):
            d["options"] = [_as_text(o).strip() for o in d["options"]]
        # accept the answer as an index OR as the exact option text
        if "correct_index" not in d or d.get("correct_index") is None:
            ans = d.get("answer", d.get("correct", d.get("correct_answer")))
            opts = d.get("options") or []
            if isinstance(ans, bool):
                pass
            elif isinstance(ans, int):
                d["correct_index"] = ans
            elif isinstance(ans, str) and ans.strip() in opts:
                d["correct_index"] = opts.index(ans.strip())
        d["explanation"] = _as_text(d.get("explanation", ""))
        return d

    @field_validator("options")
    @classmethod
    def _valid_options(cls, v: list[str]) -> list[str]:
        cleaned = [o for o in v if o]
        if len(cleaned) < 3:
            raise ValueError("need >= 3 non-empty options")
        if len(set(cleaned)) != len(cleaned):
            raise ValueError("options must be distinct")
        return cleaned

    @model_validator(mode="after")
    def _index_in_range(self):
        if not 0 <= self.correct_index < len(self.options):
            raise ValueError("correct_index out of range")
        return self


async def generate_mcq_question(
    *,
    company_id: str | None,
    level: str,
    round_type: str,
    difficulty: str,
    focus: str | list[str],
    seed: int | None = None,
) -> GenerationResult:
    """Generate ONE multiple-choice question for an OA MCQ section.

    `focus` is an MCQ topic id/label (data/mcq_topics.json), e.g. "os" or "Operating Systems";
    a random subtopic is sampled for variety. LLM-only with a small JSON retry. Company flavour
    is irrelevant (CS fundamentals are universal), so `company_id` is carried only for payload
    scoping and is typically None (the shared pool). Lets QuotaExhaustedError propagate so the
    seeder can stop cleanly.
    """
    from datetime import datetime, timezone

    rng = random.Random(seed)
    chosen_focus = (
        rng.choice(focus) if isinstance(focus, list) and focus else (focus if isinstance(focus, str) else "")
    )
    # `focus` is a topic id/label, optionally pinned to a concept as 'topic::subtopic' (the seeder
    # pins one per slot so every concept is covered; the live path may pass just a topic).
    topic_key, _, explicit_sub = chosen_focus.partition("::")
    topic = resolve_mcq_topic(topic_key) or {
        "id": (topic_key or "general").lower().replace(" ", "_"),
        "category": "cs_fundamentals",
        "label": topic_key or "Computer Science",
        "subtopics": [topic_key] if topic_key else ["fundamentals"],
    }
    subtopics = topic.get("subtopics") or [topic["label"]]
    subtopic = explicit_sub.strip() or rng.choice(subtopics)
    nonce = uuid4().hex[:8]

    prompt = "\n".join(
        [
            f"Write ONE original {difficulty} multiple-choice question for a software-engineering "
            f"online assessment.",
            "",
            f"Topic area: {topic['label']} ({topic['category']})",
            f"Specific concept to test: {subtopic}",
            f"Difficulty calibration: {_MCQ_DIFFICULTY_GUIDE.get(difficulty, _MCQ_DIFFICULTY_GUIDE['medium'])}",
            "",
            "Requirements:",
            "- Exactly FOUR options, exactly ONE unambiguously correct; the other three are plausible "
            "distractors that reflect real misconceptions, not obviously silly.",
            "- Self-contained and unambiguous — a knowledgeable person agrees on the single answer.",
            "- For predict-the-output topics, include a short, correct, deterministic code snippet and "
            "name the language; the correct option must be its ACTUAL output.",
            "- No 'all of the above' / 'none of the above'; no option prefixes like 'A)'.",
            f"- Fresh wording and values; do NOT reuse a canonical textbook example verbatim. (seed {nonce})",
            "",
            _MCQ_SCHEMA,
        ]
    )

    llm = get_generation_llm(temperature=settings.GENERATION_TEMPERATURE, json_mode=True, model=settings.GROQ_MODEL)
    error = "no attempts made"
    for attempt in range(1, _OPEN_MAX_ATTEMPTS + 1):
        try:
            raw = await _invoke_llm(llm, _MCQ_SYSTEM, prompt)
        except _GroqBadRequestError:  # type: ignore[misc]
            error = "groq json_validate_failed"
            continue
        data = _extract_json(raw)
        if not data:
            error = "unparseable JSON"
            continue
        try:
            mcq = _GeneratedMCQ(**data)
        except ValidationError as e:
            error = f"schema validation failed: {e.errors()[:2]}"
            continue

        stem = mcq.question.strip()
        title = (stem.splitlines()[0].strip() if stem else "") or f"{topic['label']}: {subtopic}"
        payload = {
            "company_id": company_id,
            "type": MCQ_ROUND_TYPE,
            "difficulty": difficulty,
            "title": title[:255],
            "description": stem,
            "tags": [topic["category"], topic["id"], subtopic],
            "constraints": None,
            "examples": None,
            "starter_code": None,
            "reference_solution": None,
            "test_cases": None,
            "mcq": {
                "options": mcq.options,
                "correct_index": mcq.correct_index,
                "explanation": mcq.explanation.strip(),
                "category": topic["category"],
            },
            "validated_at": datetime.now(timezone.utc),
        }
        return GenerationResult(question=payload, attempts=attempt)
    return GenerationResult(question=None, attempts=_OPEN_MAX_ATTEMPTS, error=error)


def generator_for(round_type: str):
    """Pick the generator for a round type: MCQ, machine-coding spec, open prompt, or validated coding."""
    if round_type == MCQ_ROUND_TYPE:
        return generate_mcq_question
    if round_type == "machine_coding":
        return generate_machine_coding_question
    if round_type in OPEN_ROUND_TYPES:
        return generate_open_question
    return generate_question
