# RoundZero

🔗 **Live demo:** https://YOUR-APP.vercel.app &nbsp;·&nbsp; _(replace with your Vercel URL after deploying)_

**A voice-first, multi-agent mock-interview platform.** Pick a company and level, and
RoundZero runs a full, multi-round interview loop — coding, system design, machine
coding, and voice conversations with an AI interviewer — then scores you with a detailed,
dimension-by-dimension scorecard.

Each round is driven by a dedicated AI agent that adopts the target company's persona
(values, leadership principles, interview style, and the level bar), so a Google SDE-2
loop feels different from an Amazon one.

---

## Features

- **Full interview loops** across 15 companies × 3 levels (SDE-1/2/3), assembled from 8
  round types: Online Assessment, DSA, System Design, Machine Coding, Technical Resume,
  Behavioral, Hiring Manager, and HR.
- **Live, validated coding problems.** DSA/OA questions are generated on demand and
  validated by *executing* a reference solution in [Judge0](https://judge0.com/) before
  they're ever shown — examples and test-case outputs are derived from real runs, not the
  model's claims. A seeded question bank serves as a fallback when the LLM is rate-limited.
- **Voice-first conversational rounds.** Behavioral / HM / HR / system-design rounds are
  spoken: browser speech-to-text in, streamed LLM replies out, spoken back via in-browser
  [Kokoro](https://github.com/hexgrad/kokoro) TTS (WASM, no server cost).
- **Real interview tools** — a Monaco code editor with a 5-language function-contract
  harness, an Excalidraw whiteboard for system design (screenshots streamed to the agent),
  and resume parsing via Gemini vision for the resume round.
- **Detailed scorecard** — per-dimension radar, per-round breakdown, and an improvement plan.
- **Exam mode** (production) — fullscreen, proctoring, paste-lock, and a timed submit gate.

## Architecture

```
                         ┌──────────────────────────────┐
   Browser (Vercel)      │  React + Vite + TS + Tailwind │
   ──────────────────────│  Monaco · Excalidraw · Kokoro │
        REST + WSS        │  Zustand store · WebSpeech    │
                         └──────────────┬───────────────┘
                                        │
                         ┌──────────────▼───────────────┐
   API (Render, Docker)  │  FastAPI · WebSockets         │
                         │  Multi-agent orchestrator     │
                         │  ├─ question generator        │
                         │  ├─ DSA / system-design agents │
                         │  ├─ behavioral / HM / HR agent │
                         │  ├─ resume + scoring agents    │
                         └───┬──────────┬─────────┬──────┘
                             │          │         │
                    ┌────────▼──┐ ┌─────▼────┐ ┌──▼────────────┐
                    │ Postgres  │ │  Redis   │ │  LLMs + Judge0 │
                    │  (Neon)   │ │(Upstash) │ │ Groq · Gemini  │
                    └───────────┘ └──────────┘ └───────────────┘
```

**Stack:** FastAPI · SQLAlchemy (async) + Alembic · PostgreSQL · Redis · LangChain ·
Groq (Llama 3.3 70B for generation/scoring, Llama 3.1 8B for live chat) · Gemini 2.5
Flash (vision) · Judge0 (code execution) · React 18 · Vite · TypeScript · Tailwind ·
Zustand · Monaco · Excalidraw · Kokoro-js.

## Local development

Everything except the frontend runs via Docker Compose.

```bash
# 1. Backend + Postgres + Redis
cp backend/.env.example backend/.env      # then fill GROQ_API_KEY (and GEMINI_API_KEY)
docker compose up -d                       # runs migrations and starts the API on :8000

# 2. Frontend
cp frontend/.env.example frontend/.env     # default points at http://localhost:8000
cd frontend && npm install && npm run dev   # http://localhost:5173
```

The API auto-applies Alembic migrations on start. Health check: `GET http://localhost:8000/health`.

### Seeding the question bank (optional)

The app generates questions live, so this is optional — it just adds a fallback pool and
saves quota. See [`SEEDING_COMMANDS.md`](SEEDING_COMMANDS.md). Quick start:

```bash
docker compose exec backend python -m app.scripts.seed_questions --shared --type all --coverage
docker compose exec backend python -m app.scripts.seed_questions --shared --type dsa
```

## Deployment (free tier)

Backend → **Render**, frontend → **Vercel**, Postgres → **Neon**, Redis → **Upstash**,
code execution → public **Judge0**. Question generation is live, so you can deploy with an
empty/partial bank and seed over time.

**1. Postgres (Neon)** — create a project, copy the connection string, and convert it to
the asyncpg driver:
`postgresql+asyncpg://USER:PASS@HOST/DB` (drop any `?sslmode=...` query — asyncpg handles TLS).

**2. Redis (Upstash)** — create a database, copy the **TLS** URL: `rediss://default:PASS@HOST:PORT`.

**3. Backend (Render)** — push this repo to GitHub, then Render → **New → Blueprint** and
select it ([`render.yaml`](render.yaml) provisions the service). After it's created, set the
`sync: false` env vars in the dashboard:

| Variable | Value |
|---|---|
| `GROQ_API_KEY` | from console.groq.com |
| `GEMINI_API_KEY` | from aistudio.google.com (optional; only the resume/whiteboard vision needs it) |
| `DATABASE_URL` | the Neon asyncpg URL from step 1 |
| `REDIS_URL` | the Upstash `rediss://` URL from step 2 |
| `ALLOWED_ORIGINS` | `["https://YOUR-APP.vercel.app"]` (JSON array) |

`ENVIRONMENT=production`, `JUDGE0_URL`, and a generated `JWT_SECRET_KEY` are set by the
blueprint. Migrations run automatically on boot.

**4. Frontend (Vercel)** — import the repo, set **Root Directory** to `frontend`, and add
one env var: `VITE_API_URL=https://YOUR-API.onrender.com` (Vite inlines it at build, so
redeploy after changing it). [`frontend/vercel.json`](frontend/vercel.json) handles the
SPA rewrites. The WebSocket URL is derived automatically (`https`→`wss`).

**5. Wire CORS** — once Vercel gives you the domain, make sure `ALLOWED_ORIGINS` on Render
includes it, then redeploy the backend.

**6. (Optional) copy a seeded bank to prod** — generate locally, then load into Neon:

```bash
docker compose exec postgres pg_dump -U postgres -d roundzero \
  --data-only --table=question_bank --no-owner > question_bank.sql
psql "postgresql://USER:PASS@HOST/DB?sslmode=require" < question_bank.sql   # plain psql URL here
```

### Notes

- Render's free web service **spins down when idle** — the first request after a lull can
  take ~50s to cold-start. Fine for a portfolio demo.
- Groq's free tier is **100k tokens/day**; the live path fails over to the seeded bank when
  exhausted, and per-user rate limits (enabled in production) keep the budget sustainable.
- The public Judge0 instance is shared and occasionally slow; for heavier use, switch
  `JUDGE0_URL` to a RapidAPI instance and set `JUDGE0_API_KEY`.
