<div align="center">

# 🎯 RoundZero

### The mock interview that talks back.

<img width="1477" height="667" alt="image" src="https://github.com/user-attachments/assets/b5d53224-82d6-46f7-8336-5ea791d3829f" />


Pick a company. Pick a level. Then sit through a *real* multi-round loop — coding, system
design, machine coding, and **live voice conversations** with an AI interviewer that thinks
like that company — and walk away with a recruiter-grade scorecard telling you exactly where
you stand.

[![▶ Live Demo](https://img.shields.io/badge/▶_Live_Demo-round--zero-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://round-zero-tirth-v1.vercel.app)

![Python](https://img.shields.io/badge/Python_3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React_18-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/Postgres-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)
![LangChain](https://img.shields.io/badge/LangChain-1C3C3C?logo=langchain&logoColor=white)
![Groq](https://img.shields.io/badge/Groq-F55036?logo=groq&logoColor=white)

</div>

> Most prep tools hand you flashcards. **RoundZero hands you the interview** — the nerves, the
> follow-up questions, the whiteboard, the "walk me through your thinking," all of it.

<!-- 👉 Drop a demo GIF here for maximum impact: ![demo](docs/demo.gif) -->

---

## ✨ What makes it different

- 🎙️ **Voice-first, not a chatbox.** You actually *speak* to the interviewer and it speaks
  back — browser speech-to-text in, streamed LLM replies out, voiced by an in-browser neural
  TTS engine (runs as WASM in the tab, so **zero server cost**).
- 🧠 **A dedicated AI agent for every round.** Eight specialist interviewers — DSA, system
  design, machine coding, OA, technical résumé, behavioral, hiring-manager, and HR — each
  adopting the target company's persona: its values, leadership principles, interview style,
  and the bar for your level.
- ✅ **Coding problems that are guaranteed to run.** Every DSA/OA question is generated *and
  executed* against a reference solution in [Judge0](https://judge0.com) **before you ever see
  it** — examples and expected outputs are derived from real runs, never hallucinated by the
  model.
- 🏢 **15 companies × 3 levels.** A Google SDE-2 loop feels different from an Amazon, Stripe, or
  Netflix one — the round mix, the persona, and the difficulty all shift.
- 🛠️ **Real tools, real pressure.** A Monaco editor with a 5-language function-contract harness,
  an Excalidraw whiteboard streamed live to the system-design agent, résumé parsing via vision,
  and a proctored **exam mode** (fullscreen, paste-lock, timed submit gate).
- 📊 **A recruiter-grade scorecard.** Per-dimension radar, round-by-round breakdown, and a
  concrete improvement plan — not just a number.

## 🎬 How a session works

1. **Set up** — choose a company + level, or upload your résumé to unlock a tailored Technical
   Résumé round.
2. **Get matched** — each round generates a fresh, validated question live (a seeded bank backs
   it up when the LLM is rate-limited), so no two attempts are the same.
3. **Interview** — code it, whiteboard it, or just talk it through. The agent listens, probes
   for specifics, and follows up like a real interviewer.
4. **Get scored** — a scoring agent grades every round and assembles your scorecard and
   improvement plan.

## 🏗️ Architecture

```
                         ┌──────────────────────────────┐
   Browser (Vercel)      │  React + Vite + TS + Tailwind │
   ──────────────────────│  Monaco · Excalidraw · Kokoro │
        REST + WSS        │  Zustand · Web Speech (STT)   │
                         └──────────────┬───────────────┘
                                        │
                         ┌──────────────▼───────────────┐
   API (Render, Docker)  │  FastAPI · WebSockets         │
                         │  Multi-agent orchestrator     │
                         │  ├─ question generator (+ Judge0 validation)
                         │  ├─ DSA / system-design agents │
                         │  ├─ behavioral / HM / HR agent │
                         │  └─ résumé + scoring agents    │
                         └───┬──────────┬─────────┬──────┘
                             │          │         │
                    ┌────────▼──┐ ┌─────▼────┐ ┌──▼────────────┐
                    │ Postgres  │ │  Redis   │ │  LLMs + Judge0 │
                    │  (Neon)   │ │(Upstash) │ │ Groq · Gemini  │
                    └───────────┘ └──────────┘ └───────────────┘
```

**Backend:** FastAPI · async SQLAlchemy + Alembic · PostgreSQL · Redis · LangChain · Groq
(Llama 3.3 70B for generation/scoring, Llama 3.1 8B for low-latency live chat) · Gemini 2.5
Flash (vision: résumé + whiteboard) · Judge0 (sandboxed code execution).
**Frontend:** React 18 · Vite · TypeScript · Tailwind · Zustand · Monaco · Excalidraw ·
Kokoro-js (in-browser TTS) · Web Speech API (STT).

## 🚀 Run it locally

Everything except the frontend runs in Docker.

```bash
# 1. Backend + Postgres + Redis
cp backend/.env.example backend/.env      # then add your GROQ_API_KEY
docker compose up -d                       # migrates the DB and serves the API on :8000

# 2. Frontend
cp frontend/.env.example frontend/.env     # defaults to http://localhost:8000
cd frontend && npm install && npm run dev   # http://localhost:5173
```

Health check: `GET http://localhost:8000/health`. Migrations apply automatically on boot.

> **Optional — seed a question bank:** questions are generated live, so this just adds a
> fallback pool and saves API quota. See `SEEDING_COMMANDS.md`.

<details>
<summary><b>☁️ Deploy your own (free tier: Render + Vercel + Neon + Upstash)</b></summary>

Backend → **Render**, frontend → **Vercel**, Postgres → **Neon**, Redis → **Upstash**, code
execution → public **Judge0**. Question generation is live, so you can deploy with an empty bank
and seed over time.

**1. Postgres (Neon)** — create a project and convert the connection string to the asyncpg
driver, using the **direct** (non-pooled) endpoint:
`postgresql+asyncpg://USER:PASS@HOST/DB` (drop any `?sslmode=...&channel_binding=...` query).

**2. Redis (Upstash)** — create a database and copy the **TLS** URL: `rediss://default:PASS@HOST:PORT`.

**3. Backend (Render)** — push to GitHub, then Render → **New → Blueprint** and select the repo
(`render.yaml` provisions it). After it's created, set the `sync: false` env vars in the dashboard:

| Variable | Value |
|---|---|
| `GROQ_API_KEY` | from console.groq.com |
| `GEMINI_API_KEY` | from aistudio.google.com (optional; only résumé/whiteboard vision needs it) |
| `DATABASE_URL` | the Neon asyncpg URL from step 1 |
| `REDIS_URL` | the Upstash `rediss://` URL from step 2 |
| `ALLOWED_ORIGINS` | JSON array of your frontend origins, e.g. `["https://your-app.vercel.app"]` |

`ENVIRONMENT=production`, `JUDGE0_URL`, and a generated `JWT_SECRET_KEY` are set by the blueprint.

**4. Frontend (Vercel)** — import the repo, set **Root Directory** to `frontend`, and add
`VITE_API_URL=https://your-api.onrender.com` (Vite inlines it at build, so redeploy after
changing it). `vercel.json` handles the SPA rewrites; the WebSocket URL is derived automatically.

**5. Wire CORS** — once Vercel gives you the domain, make sure `ALLOWED_ORIGINS` on Render
includes it (no trailing slash), then redeploy the backend.

**6. (Optional) copy a seeded bank to prod:**

```bash
docker compose exec postgres pg_dump -U postgres -d roundzero \
  --data-only --table=question_bank --no-owner > question_bank.sql
psql "postgresql://USER:PASS@HOST/DB?sslmode=require" < question_bank.sql
```

**Notes:** Render's free service spins down when idle (~50s cold start). Groq's free tier is
100k tokens/day — the live path fails over to the seeded bank when exhausted, and per-user rate
limits (enabled in production) keep the budget sustainable. The public Judge0 instance is shared
and occasionally slow; switch `JUDGE0_URL` to a RapidAPI instance + `JUDGE0_API_KEY` for heavier use.

</details>

---

<div align="center">

Built with FastAPI, React, and a lot of LLM orchestration.

</div>
