import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchResponse } from '../lib/api';
import { createQueryClient } from '../lib/queryClient';
import SearchPanel from './SearchPanel';

function searchWith(status: number, body: unknown) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SearchPanel workspaceId="w1" />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'penicillin?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  return fetchMock;
}

const passage = {
  chunkId: 'd1_0',
  documentId: 'd1',
  fileName: 'guide.pdf',
  page: 14,
  heading: null,
  text: 'Stop the drug at once.',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SearchPanel', () => {
  it('shows passages with a link to the page, and the route', async () => {
    const word = { ...passage, chunkId: 'd2_0', fileName: 'rules.docx', page: null };
    const response: SearchResponse = {
      route: 'EARLY_EXIT',
      searchMs: 0.4,
      passages: [passage, { ...word, heading: 'Allergies' }],
    };
    const fetchMock = searchWith(200, response);
    const link = await screen.findByRole('link', { name: 'guide.pdf, page 14' });
    expect(link).toHaveAttribute('href', '/api/documents/d1/file#page=14');
    expect(screen.getByRole('link', { name: 'rules.docx, Allergies' })).toBeInTheDocument();
    expect(screen.getByText('Route: fast · <1 ms')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"query":"penicillin?"}');
  });

  it('says when nothing matches', async () => {
    searchWith(200, { route: 'ESCALATE', searchMs: 21.6, passages: [] });
    expect(await screen.findByText(/No matching passages/)).toBeInTheDocument();
    expect(screen.getByText('Route: full · 22 ms')).toBeInTheDocument();
  });

  it('shows the server message when the search fails', async () => {
    searchWith(503, { error: 'Search is not available right now.' });
    expect(await screen.findByRole('alert')).toHaveTextContent('not available right now');
  });
});
