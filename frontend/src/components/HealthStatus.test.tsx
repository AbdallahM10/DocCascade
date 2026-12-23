import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HealthStatus from './HealthStatus';

function renderWithQuery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <HealthStatus />
    </QueryClientProvider>,
  );
}

function mockFetch(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

afterEach(() => vi.unstubAllGlobals());

describe('HealthStatus', () => {
  it('shows every service as OK when healthy', async () => {
    mockFetch(200, { status: 'ok', services: { api: 'ok', mongo: 'ok', search: 'ok' } });
    renderWithQuery();
    expect(await screen.findByText('Search service')).toBeInTheDocument();
    expect(screen.getAllByText('OK')).toHaveLength(3);
  });

  it('shows the down service on a 503', async () => {
    mockFetch(503, { status: 'degraded', services: { api: 'ok', mongo: 'ok', search: 'down' } });
    renderWithQuery();
    expect(await screen.findByText('Down')).toBeInTheDocument();
  });

  it('shows an error when the API is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    renderWithQuery();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the API');
  });
});
