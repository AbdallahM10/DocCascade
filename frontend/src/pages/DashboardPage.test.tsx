import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Evaluation, WorkspaceStats } from '../lib/api';
import { createQueryClient } from '../lib/queryClient';
import DashboardPage from './DashboardPage';

const result = { recallAt5: 0.85, mrrAt10: 0.74, meanMs: 16, fastShare: null };
const evaluation: Evaluation = {
  documents: 6,
  chunks: 699,
  groups: {
    test: {
      questions: 20,
      methods: {
        dense: { ...result, recallAt5: 0.95 },
        fast: { ...result, meanMs: 0.3 },
        full: result,
        cascade: { ...result, meanMs: 10.2 },
      },
    },
  },
};
const stats: WorkspaceStats = {
  total: 4,
  routes: [
    { route: 'EARLY_EXIT', count: 1, meanMs: 0.4, medianMs: 0.4, p90Ms: 0.4 },
    { route: 'ESCALATE', count: 3, meanMs: 20, medianMs: 19, p90Ms: 31 },
  ],
  llmMedianMs: 850,
  saved: { ms: 20, share: 0.245 },
  recent: [
    {
      id: 'q1',
      query: 'Allergy?',
      route: 'EARLY_EXIT',
      searchMs: 0.4,
      llmMs: null,
      createdAt: '2026-12-24T10:00:00Z',
    },
  ],
};

function renderDashboard(statsReply: WorkspaceStats, evaluationStatus = 200) {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/stats')) return new Response(JSON.stringify(statsReply));
    if (url.endsWith('/evaluation')) {
      const body = evaluationStatus === 200 ? evaluation : { error: 'Not available right now.' };
      return new Response(JSON.stringify(body), { status: evaluationStatus });
    }
    const workspace = { id: 'w1', name: 'Clinic', role: 'member' };
    return new Response(JSON.stringify({ workspace, members: [] }));
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={['/workspaces/w1/dashboard']}>
        <Routes>
          <Route path="/workspaces/:id/dashboard" element={<DashboardPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DashboardPage', () => {
  it('shows the workspace numbers and the comparison', async () => {
    renderDashboard(stats);
    expect(await screen.findByText('1 of 4 questions')).toBeInTheDocument();
    expect(screen.getByText('about 20 ms in total, estimated')).toBeInTheDocument();
    expect(screen.getByText('850 ms')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Allergy?' })).toBeInTheDocument();

    const row = (await screen.findByRole('rowheader', { name: /Normal RAG/ })).closest('tr')!;
    expect(within(row).getByText('95%')).toBeInTheDocument();
    expect(screen.getByText(/20 test questions about 6 public guides/)).toBeInTheDocument();
  });

  it('explains an empty workspace, and one failed part does not hide the other', async () => {
    renderDashboard({ total: 0, routes: [], llmMedianMs: null, saved: null, recent: [] }, 503);
    expect(await screen.findByText(/No questions yet/)).toBeInTheDocument();
    // The app tries a failed request again after one second, so wait longer than that.
    const alert = await screen.findByRole('alert', {}, { timeout: 4000 });
    expect(alert).toHaveTextContent('Not available right now');
  });
});
