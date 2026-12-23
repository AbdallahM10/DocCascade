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

## Step 2: auth and workspaces

- **JWT in an httpOnly, SameSite=Lax cookie** (not localStorage): JavaScript cannot read it, so an XSS bug cannot steal it; other sites cannot send it with POST/DELETE, which blocks CSRF. Limit: logging out clears the cookie but does not cancel a copied token, which stays valid until it expires (7 days).
- **Membership is its own collection** with a unique `(workspaceId, userId)` index: the database itself prevents duplicates, and the access check is one indexed lookup.
- **The role is read from the database on every request, not stored in the JWT**: removing a member takes effect at once.
- **Outsiders get 404, not 403**: they cannot find out which workspaces exist. Members who are not admins get 403.
- **Same message and similar timing for a wrong password and an unknown email**: login does not reveal who has an account. Registration does say when an email is taken; hiding that would need email verification.
- **The owner cannot be removed**: a workspace always keeps at least one admin.
- **Backend tests use a real MongoDB** (throwaway databases on the Docker one): they check the real unique indexes, which a mock would not.
- **MongoDB and API ports are bound to 127.0.0.1**: the local database has no password, so other machines on the network must not reach it.
- **No CORS setup**: the browser always uses one origin (Vite proxy in dev, nginx in Docker).
- **Docker health checks use `127.0.0.1`, not `localhost`**: in Alpine images `localhost` can resolve to IPv6 first, and nginx listens on IPv4 only.
- **DocMind's MongoDB uses host port 27018**: the default 27017 is often taken by a MongoDB installed on the PC, and dev or tests would then silently use the wrong database.
