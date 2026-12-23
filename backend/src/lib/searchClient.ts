/**
 * Small HTTP client for the internal Python search service.
 * Every request carries the shared secret in the `X-Internal-Key` header.
 */
export interface SearchClientOptions {
  baseUrl: string;
  internalKey: string;
  timeoutMs?: number;
}

export class SearchClient {
  constructor(private readonly options: SearchClientOptions) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('X-Internal-Key', this.options.internalKey);
    return fetch(new URL(path, this.options.baseUrl), {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 3000),
    });
  }

  /** Returns true when the search service answers `GET /health` with 200. */
  async health(): Promise<boolean> {
    try {
      const res = await this.request('/health');
      return res.ok;
    } catch {
      return false;
    }
  }
}
