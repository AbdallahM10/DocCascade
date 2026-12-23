export type ServiceStatus = 'ok' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  services: { api: ServiceStatus; mongo: ServiceStatus; search: ServiceStatus };
}

/**
 * GET /api/health. A 503 still has a useful JSON body (which service is down),
 * so we read the body for both 200 and 503.
 */
export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health', { credentials: 'include' });
  if (res.status !== 200 && res.status !== 503) {
    throw new Error(`Health check failed (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}
