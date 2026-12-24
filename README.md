# DocMind

> Ask questions about your team's documents. Get a short answer, the source file, and the exact page with the passage highlighted.

**Status:** work in progress (Step 5 of 7 done: answers with sources).

## What makes it different: Cascaded Blended RAG

Most RAG apps run the same expensive search for every question. DocMind first runs a fast **BM25** search. A **router** reads the BM25 scores and decides:

- **EARLY_EXIT**: BM25 is clearly confident, so use its results (fast and cheap).
- **ESCALATE**: unclear, so run the full blended search (BM25 + MiniLM dense embeddings), fused with Reciprocal Rank Fusion (k = 60).

Every query logs its route and stage timings, and the dashboard shows the time saved on your own documents.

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
