# DocCascade

**Ask questions about your team's documents. Get a short answer, the source file, and the exact page with the passage highlighted.**

If the documents do not contain the answer, DocCascade is built to say so instead of guessing.

![Asking a question, opening the highlighted source, then asking something the documents do not cover](docs/images/demo.gif)

**Built with:** React, TypeScript, Node.js, Express, MongoDB, Python, FastAPI, FAISS, Docker.

## The problem

Rules and procedures sit in long PDF and Word files. Searching with Ctrl+F needs the exact word, and a general chatbot can invent an answer. DocCascade answers only from the team's own files and shows where each answer comes from, so a person can check it in one click.

## What it does

- **Cited answers**: an answer names its sources, and the page warns you if one does not. A click opens the PDF on the right page with the passage highlighted. Word files show the passage as text.
- **Teams and roles**: separate workspaces with admins, members and visitors. Nothing is shared between workspaces.
- **Approval**: a document uploaded by a member is not used in any answer until an admin approves it.
- **Public page**: an admin can turn on a link where anyone can ask questions without an account.
- **Dashboard**: which search route each question took and how long it lasted.

| Approving a document | The public page |
|---|---|
| ![List of documents with one waiting for approval](docs/images/approval.png) | ![Public page answering a question about water storage](docs/images/public-page.png) |

## What makes it different: Cascaded Blended RAG

RAG means that a program first searches the documents, then gives the best passages to an AI model that writes the answer. Most RAG apps run the same expensive search for every question. DocCascade starts with a cheap keyword search and runs the expensive one only when it is needed.

I designed and built DocCascade on my own. The search idea comes from Cascaded Blended RAG, a university research project I co-authored.

```mermaid
flowchart LR
    Q([Question]) --> B["Keyword search<br/>BM25"]
    B --> R{"Router:<br/>is BM25 confident?"}
    R -- "yes: EARLY_EXIT" --> P["Best 5 passages"]
    R -- "no: ESCALATE" --> D["Search by meaning<br/>MiniLM + FAISS"]
    D --> F["Merge both lists<br/>Reciprocal Rank Fusion, k = 60"]
    F --> P
    P --> L["AI model writes<br/>a cited answer"]
```

The router takes the fast route only if both checks pass:

1. **Coverage**: the best passage contains at least 70% of the question's words, where rare words count more. A missing word often means that the document uses a synonym.
2. **A clear winner**: the best passage has a very high score, or it clearly beats the second one and the question contains a rare word.

**Example.** For "Can I refill a soap bottle that is still half full?", the guide says "Do not add soap to a partially empty soap dispenser". Keyword search alone put that passage in 19th place, and search by meaning in 2nd. After merging, it was 3rd, so the AI model could read it and answer correctly. (Ranks from a workspace with five of the sample guides.)

The code is in [router.py](search/app/retrieval/router.py), [engine.py](search/app/retrieval/engine.py) and [fusion.py](search/app/retrieval/fusion.py).

## Measured results

Measured with DocCascade's own code on 20 test questions about [six public US government guides](docs/sample-docs/SOURCES.md) (342 pages, 699 passages). These questions were not used to tune the router.

| Method | Recall@5 | MRR@10 | Mean search time | Fast route |
|---|---|---|---|---|
| **DocCascade (router decides)** | 0.85 | 0.74 | 10.2 ms | 35% |
| Full search always (BM25 + dense) | 0.85 | 0.74 | 16.0 ms |  |
| Dense only (normal RAG) | 0.95 | 0.69 | 16.0 ms |  |
| BM25 only | 0.75 | 0.60 | 0.3 ms |  |

- **The router lost no quality** compared with always running the full search, and cut the mean search time by 36%.
- **Dense-only search found the answer slightly more often** (2 questions out of 20), but ranked it lower on average.
- **The time saved is milliseconds.** Writing the answer with the AI model takes about a second, so users will not feel it. It matters for server load, not for waiting time.

Limits: this is a small test, so one question changes Recall@5 by 0.05. The questions and their expected answers were written by an AI assistant (Claude), half in the guides' own words and half in everyday words. Times come from one Windows PC without a GPU.

The dashboard shows the same comparison next to the numbers of your own workspace:

![Dashboard with route statistics, recent questions and the comparison of search methods](docs/images/dashboard.png)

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

```mermaid
flowchart LR
    U([Browser]) --> W["React app<br/>served by nginx"]
    W -- "HTTP and Server-Sent Events" --> N["Node.js + Express API<br/>accounts, roles, uploads, chat"]
    N -- "internal key" --> S["Python search service<br/>text extraction, indexing, search"]
    N --> M[("MongoDB<br/>files, passages, chats, logs")]
    N --> L["AI model<br/>Groq, Gemini or Ollama"]
    S --> I[("Indexes on disk")]
```

| Folder | What it is |
|---|---|
| `frontend/` | React + TypeScript + Vite + Tailwind |
| `backend/` | Node.js + Express + TypeScript API (auth, uploads, chat streaming) |
| `search/` | Python FastAPI service (extraction, chunking, indexing, cascaded search). Internal only |
| `docs/` | [Decisions log](docs/decisions.md), sample documents, images |

## Run with Docker

You need Docker Desktop and a free AI key (see below). The first build downloads several gigabytes, mainly PyTorch.

```powershell
Copy-Item .env.example .env   # then set INTERNAL_API_KEY and JWT_SECRET to long random strings, and GROQ_API_KEY
docker compose up --build
```

The answers are written by an AI model. Create a free key at https://console.groq.com/keys and set `GROQ_API_KEY` in `.env`. Gemini and a local Ollama also work: set `LLM_PROVIDER` (see `.env.example`).

- App: http://localhost:8080
- API health: http://localhost:4000/api/health

To try it, register, create a workspace, and upload the PDFs from [docs/sample-docs](docs/sample-docs/).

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

GitHub Actions runs all of this on every push, then builds the Docker images and starts the whole app ([ci.yml](.github/workflows/ci.yml)).

## Limitations

- **It can miss an answer that is in the documents.** On the 20 test questions, the right passage was not among the first five in 3 cases. Asking with other words can help.
- **It can still be wrong.** The AI model is told to use only the passages, but no instruction is a guarantee. This is why every answer should show its source.
- **It works best in English.** The search is made for English text. A French question about an English guide failed in a test.
- **Each question stands alone.** "And for children?" does not work as a follow-up.
- **Scanned PDFs are refused**, because they contain no text to search.
- **The free AI plan is small.** On the free Groq plan used here, it was about 100 questions a day and two per minute.
- **It has been tested with public sample documents only**, not by a real organization. There is no hosted demo.

## Possible next steps

- Give the search by meaning more weight when few of the question's words are found, measured on new questions.
- Replace the rule-based router with a learned one.
- Read scanned documents (OCR), and support French and Arabic better.
