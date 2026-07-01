"""Judge0 CE API wrapper.

Talks to a Judge0 Community Edition instance — by default RapidAPI's judge0-ce
(per-use billing; set JUDGE0_API_KEY). Leaving the key empty falls back to the free
public `ce.judge0.com`, which is unreliable (submissions often never leave the queue).

Two submit paths (see run_code): with a key set we POST `?wait=true` for a single
synchronous request (one billed call per submission); keyless we create-then-poll,
since `wait` is disabled on the public instance.

Used by:
  - the question generator, to validate that a reference solution passes its own
    test cases before a question is seeded;
  - (later) the OA / DSA rounds, to grade candidate submissions against the same
    stored test cases.
"""
import asyncio
import base64
from dataclasses import dataclass

import httpx

from app.config import settings

# Judge0 language IDs (ce.judge0.com). Slug -> id. These are stable on CE.
LANGUAGE_IDS: dict[str, int] = {
    "python": 71,      # Python 3.8.1
    "javascript": 63,  # Node.js 12.14.0
    "typescript": 74,  # TypeScript 3.7.4
    "java": 62,        # Java OpenJDK 13.0.1
    "cpp": 54,         # C++ GCC 9.2.0
    "c": 50,           # C GCC 9.2.0
    "go": 60,          # Go 1.13.5
    "ruby": 72,        # Ruby 2.7.0
    "rust": 73,        # Rust 1.40.0
    "csharp": 51,      # C# Mono 6.6.0
}

# Judge0 submission status IDs we care about.
STATUS_ACCEPTED = 3
STATUS_WRONG_ANSWER = 4
STATUS_TLE = 5
STATUS_COMPILE_ERROR = 6
# 7-12 are runtime errors of various signals; 13 internal, 14 exec format error.
_IN_PROGRESS = {1, 2}  # In Queue, Processing


@dataclass
class RunResult:
    """Outcome of executing one source file against one stdin."""

    status_id: int
    status: str
    stdout: str
    stderr: str
    compile_output: str
    time: float | None
    memory: int | None

    @property
    def accepted(self) -> bool:
        return self.status_id == STATUS_ACCEPTED

    @property
    def compile_error(self) -> bool:
        return self.status_id == STATUS_COMPILE_ERROR


class Judge0Error(RuntimeError):
    """Raised when Judge0 is unreachable or returns an unusable response."""


def _b64(value: str | None) -> str | None:
    if value is None:
        return None
    return base64.b64encode(value.encode("utf-8")).decode("ascii")


def _unb64(value: str | None) -> str:
    if not value:
        return ""
    return base64.b64decode(value).decode("utf-8", errors="replace")


def _headers() -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if settings.JUDGE0_API_KEY:
        # RapidAPI-style auth. Harmless to send to ce.judge0.com if ever set.
        host = httpx.URL(settings.JUDGE0_URL).host
        headers["X-RapidAPI-Key"] = settings.JUDGE0_API_KEY
        headers["X-RapidAPI-Host"] = host
    return headers


def resolve_language_id(language: str) -> int:
    key = language.strip().lower()
    if key not in LANGUAGE_IDS:
        raise Judge0Error(
            f"Unsupported language '{language}'. Known: {', '.join(sorted(LANGUAGE_IDS))}"
        )
    return LANGUAGE_IDS[key]


_RESULT_FIELDS = "status_id,status,stdout,stderr,compile_output,time,memory"


async def _create_submission(
    client: httpx.AsyncClient, payload: dict
) -> str:
    resp = await client.post(
        "/submissions",
        params={"base64_encoded": "true", "wait": "false"},
        json=payload,
        headers=_headers(),
    )
    if resp.status_code >= 400:
        raise Judge0Error(f"Judge0 submission failed ({resp.status_code}): {resp.text[:300]}")
    token = resp.json().get("token")
    if not token:
        raise Judge0Error(f"Judge0 returned no token: {resp.text[:300]}")
    return token


async def _submit_and_wait(client: httpx.AsyncClient, payload: dict) -> dict:
    """Submit and get the verdict in ONE request via `?wait=true`.

    Used for hosts that support synchronous submissions (e.g. RapidAPI's
    judge0-ce). This matters for cost: on RapidAPI per-use every HTTP call is
    billed, so create-then-poll would charge for many requests per submission.
    `wait=true` costs exactly one. The public ce.judge0.com disables `wait`, so
    the keyless path still uses create-then-poll below.
    """
    resp = await client.post(
        "/submissions",
        params={"base64_encoded": "true", "wait": "true", "fields": _RESULT_FIELDS},
        json=payload,
        headers=_headers(),
    )
    if resp.status_code >= 400:
        raise Judge0Error(f"Judge0 submission failed ({resp.status_code}): {resp.text[:300]}")
    return resp.json()


async def _poll_submission(
    client: httpx.AsyncClient, token: str, *, max_polls: int = 120, interval: float = 0.75
) -> dict:
    for _ in range(max_polls):
        resp = await client.get(
            f"/submissions/{token}",
            params={"base64_encoded": "true", "fields": _RESULT_FIELDS},
            headers=_headers(),
        )
        if resp.status_code >= 400:
            raise Judge0Error(f"Judge0 poll failed ({resp.status_code}): {resp.text[:300]}")
        body = resp.json()
        status_id = (body.get("status") or {}).get("id")
        if status_id not in _IN_PROGRESS:
            return body
        await asyncio.sleep(interval)
    raise Judge0Error(f"Judge0 submission {token} did not finish in time")


def _to_result(body: dict) -> RunResult:
    status = body.get("status") or {}
    time_raw = body.get("time")
    return RunResult(
        status_id=status.get("id", 0),
        status=status.get("description", "Unknown"),
        stdout=_unb64(body.get("stdout")),
        stderr=_unb64(body.get("stderr")),
        compile_output=_unb64(body.get("compile_output")),
        time=float(time_raw) if time_raw not in (None, "") else None,
        memory=body.get("memory"),
    )


async def run_code(
    source_code: str,
    language: str,
    stdin: str = "",
    *,
    expected_output: str | None = None,
    cpu_time_limit: float | None = None,
    client: httpx.AsyncClient | None = None,
) -> RunResult:
    """Execute one source file against one stdin and return the result.

    If `expected_output` is supplied, Judge0 itself decides Accepted vs Wrong
    Answer (it trims trailing whitespace per line). Otherwise status reflects
    only successful execution (status 3) vs runtime/compile errors.
    """
    payload: dict = {
        "source_code": _b64(source_code),
        "language_id": resolve_language_id(language),
        "stdin": _b64(stdin),
        "cpu_time_limit": cpu_time_limit or settings.JUDGE0_CPU_TIME_LIMIT,
    }
    if expected_output is not None:
        payload["expected_output"] = _b64(expected_output)

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(
            base_url=settings.JUDGE0_URL, timeout=settings.JUDGE0_TIMEOUT
        )
    try:
        if settings.JUDGE0_API_KEY:
            # Hosted instance (RapidAPI): one synchronous request, quota-friendly.
            body = await _submit_and_wait(client, payload)
        else:
            # Public ce.judge0.com: `wait` is disabled, so create-then-poll.
            token = await _create_submission(client, payload)
            body = await _poll_submission(client, token)
        return _to_result(body)
    finally:
        if owns_client:
            await client.aclose()


async def run_against_cases(
    source_code: str,
    language: str,
    test_cases: list[dict],
) -> list[RunResult]:
    """Run one solution against many test cases concurrently (bounded).

    `test_cases` is a list of {"stdin": str, "expected_output": str}. Concurrency
    is capped by JUDGE0_MAX_CONCURRENCY so we stay polite to the shared instance.
    """
    semaphore = asyncio.Semaphore(settings.JUDGE0_MAX_CONCURRENCY)
    async with httpx.AsyncClient(
        base_url=settings.JUDGE0_URL, timeout=settings.JUDGE0_TIMEOUT
    ) as client:

        async def _run_one(case: dict) -> RunResult:
            async with semaphore:
                return await run_code(
                    source_code,
                    language,
                    stdin=case.get("stdin", ""),
                    expected_output=case.get("expected_output"),
                    client=client,
                )

        return await asyncio.gather(*(_run_one(c) for c in test_cases))


async def health_check() -> bool:
    """True if the configured Judge0 instance is reachable."""
    try:
        async with httpx.AsyncClient(
            base_url=settings.JUDGE0_URL, timeout=10.0
        ) as client:
            resp = await client.get("/languages", headers=_headers())
            return resp.status_code == 200
    except httpx.HTTPError:
        return False
