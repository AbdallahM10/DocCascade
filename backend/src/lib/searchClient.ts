import { z } from 'zod';

const indexResponseSchema = z.object({
  pageCount: z.number().int().nullable(),
  chunks: z.array(
    z.object({
      chunkId: z.string(),
      order: z.number().int(),
      text: z.string(),
      page: z.number().int().nullable(),
      paragraph: z.number().int().nullable(),
      charStart: z.number().int(),
      charEnd: z.number().int(),
      heading: z.string().nullable(),
    }),
  ),
});
export type IndexResult = z.infer<typeof indexResponseSchema>;

const searchResponseSchema = z.object({
  /** EARLY_EXIT: the fast search was enough. ESCALATE: the full search ran. */
  route: z.enum(['EARLY_EXIT', 'ESCALATE']),
  telemetry: z
    .object({
      s1: z.number(),
      s2: z.number(),
      gap: z.number(),
      maxIdf: z.number(),
      coverage: z.number(),
      decision: z.string(),
    })
    .nullable(),
  timings: z.object({
    loadMs: z.number(),
    bm25Ms: z.number(),
    denseMs: z.number().nullable(),
    spladeMs: z.number().nullable(),
    fusionMs: z.number().nullable(),
    totalSearchMs: z.number(),
  }),
  results: z.array(
    z.object({
      chunkId: z.string(),
      documentId: z.string(),
      score: z.number(),
      rank: z.number().int(),
    }),
  ),
});
export type SearchResult = z.infer<typeof searchResponseSchema>;

const methodSchema = z.object({
  recallAt5: z.number(),
  mrrAt10: z.number(),
  meanMs: z.number(),
  medianMs: z.number(),
  p90Ms: z.number(),
  fastShare: z.number().nullable(),
});
const evaluationSchema = z.object({
  generatedAt: z.string(),
  documents: z.number().int(),
  chunks: z.number().int(),
  groups: z.object({
    /** Questions that were not used to tune the router: the fair result. */
    test: z.object({
      questions: z.number().int(),
      methods: z.object({
        dense: methodSchema,
        fast: methodSchema,
        full: methodSchema,
        cascade: methodSchema,
      }),
    }),
  }),
});
export type Evaluation = z.infer<typeof evaluationSchema>;

export interface SearchRequest {
  workspaceId: string;
  query: string;
  topK: number;
}

export interface IndexRequest {
  workspaceId: string;
  documentId: string;
  fileName: string;
  data: Buffer;
}

/** The search service read the file and refused it. The message is safe to show. */
export class UnreadableDocumentError extends Error {}

/** What the API needs from the search service. Tests pass a fake. */
export interface SearchService {
  indexDocument(request: IndexRequest): Promise<IndexResult>;
  deleteDocument(workspaceId: string, documentId: string): Promise<void>;
  search(request: SearchRequest): Promise<SearchResult>;
  /** Results of comparing the search methods on the public sample documents. */
  evaluation(): Promise<Evaluation>;
}

export interface SearchClientOptions {
  baseUrl: string;
  internalKey: string;
}

const HEALTH_TIMEOUT_MS = 3_000;
const SEARCH_TIMEOUT_MS = 30_000;
const DELETE_TIMEOUT_MS = 30_000;
// Large PDFs take a while to read.
const INDEX_TIMEOUT_MS = 5 * 60_000;

/**
 * Small HTTP client for the internal Python search service.
 * Every request carries the shared secret in the `X-Internal-Key` header.
 */
export class SearchClient implements SearchService {
  constructor(private readonly options: SearchClientOptions) {}

  private request(path: string, timeoutMs: number, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('X-Internal-Key', this.options.internalKey);
    return fetch(new URL(path, this.options.baseUrl), {
      ...init,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  /** Returns true when the search service answers `GET /health` with 200. */
  async health(): Promise<boolean> {
    try {
      return (await this.request('/health', HEALTH_TIMEOUT_MS)).ok;
    } catch {
      return false;
    }
  }

  async indexDocument(request: IndexRequest): Promise<IndexResult> {
    const form = new FormData();
    form.set('workspaceId', request.workspaceId);
    form.set('documentId', request.documentId);
    form.set('fileName', request.fileName);
    form.set('file', new Blob([new Uint8Array(request.data)]), request.fileName);
    const res = await this.request('/index', INDEX_TIMEOUT_MS, { method: 'POST', body: form });
    if (res.status === 422) {
      const body = (await res.json()) as { detail?: unknown };
      // A string is our own message. A list is FastAPI's validation report: a bug, not a bad file.
      if (typeof body.detail === 'string') throw new UnreadableDocumentError(body.detail);
    }
    if (!res.ok) throw new Error(`Search service: POST /index returned ${res.status}`);
    return indexResponseSchema.parse(await res.json());
  }

  async deleteDocument(workspaceId: string, documentId: string): Promise<void> {
    const res = await this.request(`/index/${workspaceId}/${documentId}`, DELETE_TIMEOUT_MS, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error(`Search service: DELETE /index returned ${res.status}`);
  }

  /** The router in the search service chooses between the fast and the full search. */
  async search(request: SearchRequest): Promise<SearchResult> {
    const res = await this.request('/search', SEARCH_TIMEOUT_MS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, mode: 'auto' }),
    });
    if (!res.ok) throw new Error(`Search service: POST /search returned ${res.status}`);
    return searchResponseSchema.parse(await res.json());
  }

  async evaluation(): Promise<Evaluation> {
    const res = await this.request('/evaluation', HEALTH_TIMEOUT_MS);
    if (!res.ok) throw new Error(`Search service: GET /evaluation returned ${res.status}`);
    return evaluationSchema.parse(await res.json());
  }
}
