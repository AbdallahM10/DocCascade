# Decisions log

One line per important choice and why.

- **Three services (React, Node, Python)**: Node handles the web app (auth, uploads, streaming); Python handles search, because the research code and the ML libraries (sentence-transformers, FAISS) are Python.
- **Search service is internal only**: not published on a host port; the Node API calls it with a shared secret header `X-Internal-Key`, compared in constant time.
- **Two health endpoints on the search service**: `/health` needs the key (used by Node), `/livez` has no key (used only by the Docker health check, which has no secret).
- **`/api/health` returns 503 when a dependency is down**: monitoring tools and Docker treat non-2xx as unhealthy; the JSON body still says which service failed.
- **Env vars validated with zod at startup**: a wrong config fails immediately with a clear message, not later at runtime.
- **`createApp(deps)` takes its dependencies as arguments**: tests swap MongoDB and the search service for fakes, so unit tests need no running services.
- **Frontend served by nginx in Docker, which proxies `/api`**: same origin for the browser, so the httpOnly auth cookie works without CORS issues; `proxy_buffering off` so SSE tokens stream.
- **Heavy Python ML packages added only when first used (Steps 3–4)**: keeps Step 1 images small and fast to build.
- **Node 24 LTS in Docker images** (host has Node 25): LTS is the safer choice for a deployed service.
