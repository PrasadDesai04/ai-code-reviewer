# AI Code & PR Reviewer

A full-stack, production-ready AI Code & Pull Request Review workspace built with **Node.js, TypeScript, Express, Prisma (PostgreSQL), Redis (`ioredis`), Google Gemini (`@google/genai`), and React + Vite + Tailwind CSS**.

Developers can authenticate with JWTs, paste code snippets or public GitHub Pull Request URLs, watch Principal-SDE-style reviews stream live over Server-Sent Events (SSE), and revisit past reviews stored in PostgreSQL.

---

## Live Demo

- **Frontend (Vercel)**: [https://ai-code-reviewer-nine-lyart.vercel.app/](https://ai-code-reviewer-nine-lyart.vercel.app/)
- **Backend Health Check (Render)**: [https://ai-code-reviewer-qrgo.onrender.com/api/v1/health](https://ai-code-reviewer-qrgo.onrender.com/api/v1/health)

> **Note:** The backend runs on Render's free tier and spins down after inactivity—please allow **~45 seconds** for the initial cold-start request to wake the server.

---

## System Architecture

```mermaid
flowchart LR
    UI["React + TypeScript + Vite UI (Tailwind CSS, SSE ReadableStream)"]
    API["Express + TypeScript API (JWT Auth, Zod Validation, Error Handler)"]
    RL["Redis Rate Limiter (10 req/min/IP on /auth)"]
    REDIS["Upstash Redis (rediss:// TLS, Cache-Aside & Rate Limit)"]
    GH["GitHub REST API (Metadata + v3.diff Content Negotiation)"]
    GEMINI["Google Gemini SDK (@google/genai, gemini-3.5-flash-lite, Tool Calling)"]
    DB["Supabase PostgreSQL (Prisma ORM, Pooled :6543 / Direct :5432)"]

    UI -->|"HTTPS REST + Bearer JWT"| API
    UI -->|"POST /reviews/analyze & /analyze-pr (SSE)"| API

    API --> RL
    RL <-->|"Atomic Lua INCR/PEXPIRE"| REDIS
    API <-->|"5m Profile & 10m PR Diff Cache"| REDIS

    API <-->|"Tool: fetch_pr_details"| GEMINI
    API <-->|"PR Metadata + Unified Diff"| GH
    API <-->|"Users, Repositories & ReviewSessions"| DB
```

---

## Key Engineering Highlights

### 1. Real-Time SSE Streaming over Polling
- **Why SSE (`fetch` + `ReadableStream`)**: Instead of blocking HTTP requests until an LLM finishes or polling `GET /reviews/:id` repeatedly, `POST /api/v1/reviews/analyze` and `POST /api/v1/reviews/analyze-pr` stream named SSE events (`start`, `status`, `chunk`, `done`, `error`) over `Content-Type: text/event-stream`.
- **Resilient Framing & Cancellation**: Payloads are JSON-encoded so multi-line Markdown and refactored code blocks never break SSE `\n\n` framing. On the client, a rolling `TextDecoder` buffer handles split UTF-8/TCP frames; `AbortController` + `res.on('close')` aborts the upstream Gemini stream immediately if the user stops generation or switches reviews.
- **Pre-Stream Guardrails**: JWT verification, Zod payload validation, user-existence checks, and `GEMINI_API_KEY` checks run *before* flushing SSE headers so client/config errors return standard JSON `400`/`401`/`503` responses.

### 2. Cache-Aside Redis Caching & Fail-Open Rate Limiting
- **Profile Cache-Aside (`5`-minute TTL)**: `GET /api/v1/auth/me` checks `auth:user:<userId>` in Upstash Redis (`rediss://` TLS with SNI) before querying PostgreSQL. Cached JSON is validated and rehydrated with Zod (`z.coerce.date()`) so `Date` fields and schema shapes remain type-safe.
- **PR Diff Cache (`10`-minute TTL)**: Fetched GitHub PR metadata and diffs are cached under `github:pr:<owner>:<repo>:<number>` so repeated reviews do not burn GitHub's unauthenticated rate limit (`60` req/hr).
- **Atomic Rate Limiter**: `/api/v1/auth/*` is protected by an atomic Redis Lua script (`INCR` + conditional `PEXPIRE`, `10` requests/min/IP) to prevent race-condition keys without TTLs.
- **Graceful Degradation**: With `enableOfflineQueue: false` and `maxRetriesPerRequest: 1`, Redis outages never hang HTTP requests—rate limiting fails open and reads fall back directly to PostgreSQL or GitHub.

### 3. HTTP Content Negotiation & Gemini Function Calling
- **Content Negotiation (`Accept: application/vnd.github.v3.diff`)**: [src/services/github.service.ts](src/services/github.service.ts) fetches the same GitHub PR endpoint in parallel using `application/vnd.github+json` (title, branch, commit SHA, file stats) and `application/vnd.github.v3.diff` (raw unified diff) in a single round-trip pair, guarded by strict `https://github.com/<owner>/<repo>/pull/<number>` SSRF validation, a `10s` timeout, and `80,000`-character diff truncation.
- **Gemini Tool Calling**: `POST /api/v1/reviews/analyze-pr` binds the `fetch_pr_details` `FunctionDeclaration` so Gemini retrieves the PR metadata and diff (emitting live SSE `status` updates) before streaming a Principal-SDE PR review.

### 4. Composite Database Indexing & Supabase Pooling
- **Composite Indexes**: In [prisma/schema.prisma](prisma/schema.prisma), `review_sessions` defines `@@index([userId, createdAt])` for paginated `GET /api/v1/reviews` history (`WHERE "userId" = $1 ORDER BY "createdAt" DESC`), `@@index([userId, status])` for status-filtered queries, and `@@index([repositoryId])`. `repositories` enforces `@@unique([userId, url])` with `@@index([userId])`.
- **Connection Pooling**: Runtime queries use Supabase Supavisor Transaction Pooling (`DATABASE_URL` on port `6543` with `?pgbouncer=true`), while Prisma schema migrations use Session Pooling (`DIRECT_URL` on port `5432`).

---

## API Overview

Base prefix: `/api/v1`

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Verifies PostgreSQL (`SELECT 1`) and reports Redis connectivity |
| `POST` | `/auth/register` | Public (Rate-limited) | Registers user with `bcryptjs` hash and returns JWT |
| `POST` | `/auth/login` | Public (Rate-limited) | Authenticates credentials and returns JWT |
| `GET` | `/auth/me` | Bearer JWT (Rate-limited) | Returns user profile (`5m` Redis cache-aside) |
| `POST` | `/reviews/analyze` | Bearer JWT | Streams code review via SSE and saves to `review_sessions` |
| `POST` | `/reviews/analyze-pr` | Bearer JWT | Fetches GitHub PR via Gemini tool calling, streams SSE, and saves |
| `GET` | `/reviews` | Bearer JWT | Paginated review history scoped to authenticated user |

---

## Local Setup

### Prerequisites
- **Node.js** `>= 20` (tested on `v22`)
- **PostgreSQL** (e.g., Supabase)
- **Redis** (optional; e.g., Upstash `rediss://` — falls back gracefully if omitted)
- **Google Gemini API Key**

### 1. Configure Environment Variables
```powershell
cp .env.example .env
```
Update `.env` with your credentials:
- `DATABASE_URL` and `DIRECT_URL` (PostgreSQL)
- `JWT_SECRET` (at least 16 chars in dev, **32+ chars** in production)
- `GEMINI_API_KEY` (required for `/api/v1/reviews/analyze*`)
- `REDIS_URL` (optional; supports `redis://` and Upstash `rediss://`)
- `GITHUB_TOKEN` (optional; increases GitHub API limit from 60 to 5,000 req/hr)

*(Optional)* If running the frontend against a non-default API URL, copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_BASE_URL`.

### 2. Install Dependencies & Migrate Database
```powershell
npm install
npm --prefix frontend install
npm run prisma:migrate
```

### 3. Start Development Servers
Run backend (`http://localhost:4000`) and frontend (`http://localhost:5173`) in separate terminals:
```powershell
# Terminal 1 — Backend
npm run dev

# Terminal 2 — Frontend
npm --prefix frontend run dev
```

### Typecheck & Build Verification
```powershell
npm run typecheck
npm run build
npm --prefix frontend run typecheck
npm --prefix frontend run build
```
*(Automated via [`.github/workflows/ci.yml`](.github/workflows/ci.yml) on every push and pull request.)*

---

## Docker Setup

Both applications include multi-stage production Dockerfiles ([`Dockerfile`](Dockerfile) for the Node.js backend, [`frontend/Dockerfile`](frontend/Dockerfile) + [`frontend/nginx.conf`](frontend/nginx.conf) for Nginx-served Vite static assets).

1. Ensure `.env` exists in the project root with `JWT_SECRET` set to at least **32 characters** (enforced when `NODE_ENV=production`).
2. Build and start both containers:
   ```powershell
   docker compose up --build
   ```
3. Access the services:
   - **Frontend**: `http://localhost:5173`
   - **Backend API**: `http://localhost:4000/api/v1/health`

To stop the stack:
```powershell
docker compose down
```
