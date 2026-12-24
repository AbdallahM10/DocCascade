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
- **DocCascade's MongoDB uses host port 27018**: the default 27017 is often taken by a MongoDB installed on the PC, and dev or tests would then silently use the wrong database.

## Step 3: upload and indexing

- **Uploaded files are stored in MongoDB (GridFS)**, not on the server's disk: the free demo host loses its disk on restart, and this keeps files and their records in one place.
- **Upload answers at once with `processing`; the work runs in the background**, one document at a time: the user does not wait, and many uploads cannot overload the server. The page asks for the status every 1.5 s until nothing is processing.
- **Unfinished documents resume when the API starts**: a restart cannot leave one stuck in `processing`. This assumes one API instance; several would need a real job queue.
- **The API sends the file's bytes to the search service**, not a path: the two containers need no shared folder.
- **The search service chooses chunk ids (`<documentId>_<order>`)** and both sides use them: processing a document again replaces its chunks instead of duplicating them.
- **A document that is processing cannot be deleted (409)**: otherwise processing could write chunks back after the delete.
- **Delete order is index, chunks, file, then the document record**: if a step fails, the document is still listed and the user can retry.
- **File type is checked from the extension and the first bytes**; the type sent by the browser is ignored because the client controls it.
- **Chunks have at most 350 words and stop at a sentence end between 250 and 350 words when there is one** (300 otherwise), with 50 words of overlap. PDF chunks never cross a page, so each one has exactly one page number.
- **Word files have no page numbers**: Word decides pages when it displays the file. Chunks keep the paragraph index and the heading instead.
- **PyMuPDF calls are behind a lock**: the library is not thread-safe.
- **Any workspace member can upload and delete documents**; only managing members needs an admin.

## Step 4: smart search

The search is adapted from the Cascaded Blended RAG research (Ali Omar, Abdallah Mestrah, Abbas Yazbek). What changed, and why:

- **Lucene's IDF instead of rank_bm25's**: the original is zero or negative for words found in half of the passages or more, which breaks search in small workspaces.
- **Title and text scores are combined with a `tie_breaker` of 0.3** (as in Elasticsearch's best fields): all passages of a file share its title, so title matches alone would leave them tied.
- **Each passage is embedded in up to three pieces**: MiniLM reads about 200 words and ignores the rest, but our passages have about 300.
- **English stop words are removed from the question for BM25 and the router**: in a small collection, words like "what" can look rare and mislead both.
- **An early exit also needs coverage**: the best passage must contain at least 70% of the question's words, weighted by rarity. A missing important word often means a synonym, which only the search by meaning finds. A wrong early exit can hide the answer; a needless full search costs little.
- **The research thresholds are only starting values**: score scales depend on the documents, and the change of IDF moves them too. Step 6 calibrates them on DocCascade's own test set.
- **SPLADE is not implemented yet**: it is the slowest part and too heavy for the free demo host. The fusion accepts any number of rankings, so it can be added later.

Engineering choices:

- **Embeddings are saved per document**, not in one FAISS file: adding or deleting a document never re-embeds the others. The in-memory FAISS index is rebuilt from them, which is fast.
- **Embeddings carry a fingerprint of the text and the model**: if either changes, they are made again automatically.
- **Loading an index is timed separately (`loadMs`)**: it happens once per workspace after a change, and mixing it in would distort the comparison between routes.
- **The API loads passages from MongoDB with the workspace id again**: even a wrong answer from the search service cannot show another team's text.
- **The model is part of the Docker image and loaded at startup**: no internet needed at run time, and no user waits for it.
- **Docker builds keep pip downloads in a cache mount** and reuse `search/model-cache/` when it has the model: rebuilding on a slow connection does not download everything again.
- **A search in an empty workspace is logged with no telemetry**: the dashboard (Step 6) must leave these out, because no search ran.

## Step 5: Answers with sources

- **Groq with `openai/gpt-oss-20b` is the default model**: the planned `llama-3.1-8b-instant` was retired by Groq in August 2026, and this is the replacement Groq recommends (https://console.groq.com/docs/deprecations). Model names are env vars, because free models change often.
- **One client for Groq, Gemini and Ollama**: all three accept the OpenAI chat format, so only the address, key and model name differ. The rest of the app sees only `LlmProvider`.
- **The search runs before the stream starts**: problems such as "search is down" are then normal HTTP errors, and only the model can fail in the middle of a stream.
- **If no passage is found, the model is not called**: with nothing to read, it could only invent an answer.
- **Citations are checked by code, not trusted**: numbers that match no passage are removed, and any form of "not found" becomes the exact sentence with no sources.
- **If the model forgets to cite, the code adds the source** when one passage contains at least 60% of the answer's words. Otherwise the page warns that there is no source. This happened in a test with the real model.
- **The highlighted words are chosen by code**: the one to three sentences of the passage that share the most words with the claim. Asking the model to quote would be slower, and it could misquote. Limit: when the answer is in another language than the document, the whole passage is highlighted.
- **The highlight is found by comparing letters and digits only**: PyMuPDF (extraction) and pdf.js (display) disagree on spaces, hyphens and joined letters. If the text is still not found, the quote stays visible above the page.
- **Word files show the passage as text**: browsers cannot display .docx, and converting to PDF would need LibreOffice.
- **Messages are saved only when the answer is complete**: a failed or stopped answer leaves nothing half-finished.
- **Conversations are private to their author**, and closed to people removed from the workspace.
- **Each question is searched on its own**: earlier messages are not sent to the model, so "and for children?" does not work as a follow-up. Rewriting follow-ups with the model is a possible extra after the MVP.
- **The search panel from Step 4 was replaced by the chat**, along with its `POST /search` route.
- **`fetch` instead of `EventSource` in the browser**: `EventSource` can only send GET requests, and a question belongs in a POST body.
- **The "legacy" build of pdf.js**: the normal one failed to open PDFs in Chrome 123 (early 2024). Not every visitor has the newest browser.

## Step 6: Dashboard and evaluation

- **Six US government guides as test documents**: public domain, realistic for an organization, and small enough for the repository. Sources are in `docs/sample-docs/SOURCES.md`.
- **40 questions, written before running any search**: half use the guide's words, half everyday words. Keyword search is good at the first kind and weak at the second, so using only one kind would favour one method.
- **Half the questions tune the router, the other half measure it**: measuring on the tuning questions would make the result look better than it is.
- **The test set stores quotes, not passage ids**: it stays valid if the chunking changes.
- **Answers stated in a second place were added after the first run**, by checking the top results of all methods in the same way. Otherwise a method could be punished for finding a correct passage that was not in the answer key.
- **Tuning rule, fixed before tuning**: use the fast route as often as possible without losing Recall@5 or MRR@10 against the full search. Result: `high=60, gap=1` in place of the research values `24, 4`. The gain is one question out of 20, so the research values also worked well here.
- **Dense-only had the better Recall@5 (0.95 against 0.85) on the test questions.** It is reported and nothing was changed after seeing it: tuning on the test questions would make them useless. A weighted fusion is an idea to try with new questions.
- **The prompt forbids turning a related passage into a yes or no**: the model once answered that ICU nurses "may" wear artificial nails, while the guideline forbids it. The right passage had not been found, and the model guessed from a related one. It now says it could not find the answer. This lowers the risk but cannot remove it, which is why every answer shows its source.
- **The app waits and retries when Groq's limit ends within 30 seconds**: the free plan allows 8,000 tokens and 10 requests per minute for the whole app, and a question on real documents uses about 3,500 tokens. To review before the public demo (Step 7).
- **The dashboard shows totals for the team, but only your own questions**: conversations are private, so the query list must be too.
- **"Time saved" is an estimate**: fast questions × (average full search − average fast search). It stays empty until both routes were used.
- **The comparison on the dashboard comes from the sample guides, not from the team's documents**, and the page says so: nobody has marked the right answers in the team's files.
- **The default model is now `openai/gpt-oss-120b`, not `20b`**: the owner's first test found a miss. For "Can I refill a soap bottle that is still half full?", the search found the right passage (third of five), but the small model said it was not there, every time. The large model answered correctly every time, in under a second, and still refused the "fake nails" question when the rule was missing from its passages. More thinking for the small model also worked. This was a small check: two questions, two to three tries each. On the owner's free Groq plan both models have the same limits (read from the response headers on 2026-12-24): 100 requests a day and 8,000 tokens a minute, counted per model. The public demo must plan for this.

## After the owner's test: roles, approval and waiting time

- **Three roles**: admin, member and visitor. Members could delete any document before, so one mistake could remove a main guide. They now delete only what they uploaded.
- **A member's upload is not indexed until an admin approves it**: it cannot reach any answer by accident, because its text is in neither the index nor the database. Only its uploader and the admins can see it.
- **To refuse a document, an admin deletes it**: a separate "rejected" status would need its own screens and clean-up. Limit: the member is not told why.
- **Visitors are refused by default**: `requireMember` rejects them, and only the routes for asking use `requireAccess`. A new route is closed to visitors unless someone opens it on purpose.
- **Visitors see the file name and page of a source, but no text, link or id**: they can tell staff which rule was used. The list of passages sent before the answer is empty for them, because it names documents that the answer may not use.
- **A visitor's answer can still contain what any approved document says**: hiding the files does not hide their content. Confidential documents belong in a separate workspace.
- **Questions no longer wait for indexing to finish**: one waited 14.7 s in a test. The model can do one thing at a time, and the indexing loop took it back before the question got its turn. A fair lock and batches of 8 instead of 32 brought the longest wait down to 0.35 s in a small measurement, with the same indexing speed.

## Public page

- **A public link per workspace, off by default**: a company can put it on its website, and people can try the demo without an account. Only admins can turn it on or see it.
- **The link holds 128 random bits**: nobody can guess it, and it does not reveal the workspace id. Turning the page off deletes it for good.
- **Whoever opens the link is treated as a visitor**: the same code hides sources and ids, so there is no second set of rules to keep safe.
- **The conversation is not saved**: there is no account to give it back to. Only the query log is kept, without a user, for the statistics and the daily limit. The page says that questions are recorded.
- **Two daily limits**: 50 questions for all public pages together, because the free AI plan allows about 100 a day for the whole app, and 15 per IP address. The count per IP is in memory, so a restart resets it. People who share one address share the 15.
- **Each public question stands alone**, like in the team chat. The page says so.

## Step 7: Finish and publish

- **No hosted demo for now** (owner's decision): nobody needs the app every day, and a GIF, screenshots and a Docker setup show it well enough. Hugging Face, the planned host, now needs a paid plan for Docker apps (https://huggingface.co/docs/hub/spaces-overview).
- **CI starts the whole app from a fresh clone** after the tests: this catches files that exist only on the developer's PC.
- **Diagrams are written in Mermaid**: GitHub draws them, and they can be changed like text.
- **A known miss is in the README's limits**: for "When should alcohol-based hand rub be used for decontaminating hands?", the right passage was 12th by keywords, 4th by meaning and 8th after merging, so neither route sends it to the model. It was not tuned away, because one question is not enough to change the search.
- **Renamed from DocMind to DocCascade before publishing**: thousands of GitHub repositories already use the first name, and the new one points to the cascaded search. The database and the Docker project keep the old name `docmind`, so existing data still works.
