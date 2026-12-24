# DocMind

> Ask questions about your team's documents. Get a short answer, the source file, and the exact page with the passage highlighted.

**Status:** work in progress (Step 6 of 7 done: dashboard and evaluation).

## What makes it different: Cascaded Blended RAG

Most RAG apps run the same expensive search for every question. DocMind first runs a fast **BM25** search. A **router** reads the BM25 scores and decides:

- **EARLY_EXIT**: BM25 is clearly confident, so use its results (fast and cheap).
- **ESCALATE**: unclear, so run the full blended search (BM25 + MiniLM dense embeddings), fused with Reciprocal Rank Fusion (k = 60).

Every query logs its route and stage timings, and the dashboard shows the time saved on your own documents.

## Measured results

Measured with DocMind's own code on 20 test questions about [six public US government guides](docs/sample-docs/SOURCES.md) (342 pages, 699 passages). These questions were not used to tune the router.

| Method | Recall@5 | MRR@10 | Mean search time | Fast route |
|---|---|---|---|---|
| **DocMind (router decides)** | 0.85 | 0.74 | 10.2 ms | 35% |
| Full search always (BM25 + dense) | 0.85 | 0.74 | 16.0 ms |  |
| Dense only (normal RAG) | 0.95 | 0.69 | 16.0 ms |  |
| BM25 only | 0.75 | 0.60 | 0.3 ms |  |

- **The router lost no quality** compared with always running the full search, and cut the mean search time by 36%.
- **Dense-only search found the answer slightly more often** (2 questions out of 20), but ranked it lower on average.
- **The time saved is milliseconds.** Writing the answer with the AI model takes about a second, so users will not feel it. It matters for server load, not for waiting time.

Limits: this is a small test, so one question changes Recall@5 by 0.05. The questions and their expected answers were written by an AI assistant (Claude), half in the guides' own words and half in everyday words. Times come from one Windows PC without a GPU.

Run it again (from `search/`): `python -m app.eval.calibrate` tunes the router, and `python -m app.eval.compare` makes this table and the dashboard's numbers.

## Who can do what

| | Admin | Member | Visitor |
|---|---|---|---|
| Ask questions | yes | yes | yes |
| Open the sources and documents | yes | yes | no (sees file name and page) |
| Upload documents | yes | yes, after an admin approves | no |
| Delete documents | any | their own | no |
| Manage people | yes | no | no |

A document that waits for approval is not indexed, so no answer can use it. A visitor's answers can come from any approved document of the workspace, so keep confidential documents in a separate one.

**Public page:** an admin can turn on a public link for a workspace. Anyone with the link can then ask questions without an account, with the same limits as a visitor. The number of questions per day is limited (`PUBLIC_DAILY_LIMIT`), and turning the page off makes the old link useless.

## Architecture

```
[React frontend] --HTTP/SSE--> [Node/Express API] --HTTP--> [Python search service]
                                      |                           |
                                  [MongoDB]                 indexes on disk
                                      |
                                [LLM provider]
```

| Folder | What it is |
|---|---|
| `frontend/` | React + TypeScript + Vite + Tailwind |
| `backend/` | Node.js + Express + TypeScript API (auth, uploads, chat streaming) |
| `search/` | Python FastAPI service (extraction, chunking, indexing, cascaded search). Internal only |
| `docs/` | Decisions log, diagrams, sample documents |

## Run with Docker

Requirements: Docker Desktop.

```powershell
Copy-Item .env.example .env   # then set INTERNAL_API_KEY and JWT_SECRET to long random strings, and GROQ_API_KEY
docker compose up --build
```

The answers are written by an AI model. Create a free key at https://console.groq.com/keys and set `GROQ_API_KEY` in `.env`. Gemini and a local Ollama also work: set `LLM_PROVIDER` (see `.env.example`).

- App: http://localhost:8080
- API health: http://localhost:4000/api/health

## Run for development (without Docker for the app code)

```powershell
docker compose up -d mongo                      # database only

# search service
cd search
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000

# backend (new terminal)
cd backend; npm install; npm run dev

# frontend (new terminal)
cd frontend; npm install; npm run dev           # http://localhost:5173
```

## Tests and lint

The backend tests need MongoDB running: `docker compose up -d mongo`.

```powershell
cd backend;  npm run lint; npm run typecheck; npm test
cd frontend; npm run lint; npm run typecheck; npm test
cd search;   .venv\Scripts\python -m ruff check .; .venv\Scripts\python -m pytest
```
