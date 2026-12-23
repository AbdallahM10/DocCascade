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
}

export interface SearchClientOptions {
  baseUrl: string;
  internalKey: string;
}

const HEALTH_TIMEOUT_MS = 3_000;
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
}
