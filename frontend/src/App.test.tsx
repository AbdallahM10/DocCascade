import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { createQueryClient } from './lib/queryClient';

const nour = { id: 'u1', name: 'Nour', email: 'nour@example.com' };
const sami = { id: 'u2', name: 'Sami', email: 'sami@example.com' };

type Reply = [status: number, body?: unknown];

/** Fakes the API: each "METHOD /path" maps to a status and a JSON body. */
function mockApi(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const [status, body] = routes[`${init?.method ?? 'GET'} ${url}`] ?? [404, { error: 'No mock' }];
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderAt(path: string) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function workspaceReply(role: 'admin' | 'member', publicToken: string | null = null): Reply {
  return [
    200,
    {
      workspace: { id: 'w1', name: 'City Hospital', role },
      members: [
        { ...nour, role: 'admin', isOwner: true },
        { ...sami, role: 'member', isOwner: false },
      ],
      publicToken,
    },
  ];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('login', () => {
  it('sends a logged-out user to login, then back to the page they wanted', async () => {
    mockApi({
      'GET /api/auth/me': [401, { error: 'Please log in' }],
      'POST /api/auth/login': [200, { user: nour }],
      'GET /api/workspaces/w1': workspaceReply('member'),
    });
    renderAt('/workspaces/w1');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: nour.email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct-horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'City Hospital' })).toBeInTheDocument();
  });

  it('shows the server message when the password is wrong', async () => {
    mockApi({
      'GET /api/auth/me': [401, { error: 'Please log in' }],
      'POST /api/auth/login': [401, { error: 'Wrong email or password' }],
    });
    renderAt('/login');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: nour.email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password');
  });

  it('shows field errors on the register form', async () => {
    mockApi({
      'GET /api/auth/me': [401, { error: 'Please log in' }],
      'POST /api/auth/register': [
        400,
        { error: 'Please check the form', fields: { email: 'Enter a valid email address' } },
      ],
    });
    renderAt('/register');
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Nour' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct-horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
  });

  it('logs out and returns to the login page', async () => {
    mockApi({
      'GET /api/auth/me': [200, { user: nour }],
      'GET /api/workspaces': [200, { workspaces: [] }],
      'POST /api/auth/logout': [204],
    });
    renderAt('/');
    expect(await screen.findByText(/You have no workspaces yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  });

  it('returns to login when the session expires while the app is open', async () => {
    mockApi({
      'GET /api/auth/me': [200, { user: nour }],
      'GET /api/workspaces': [401, { error: 'Please log in' }],
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  });
});

describe('workspace settings', () => {
  it('lets an admin remove members, but not the owner', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': [200, { user: nour }],
      'GET /api/workspaces/w1': workspaceReply('admin'),
      'DELETE /api/workspaces/w1/members/u2': [204],
    });
    vi.stubGlobal('confirm', () => true);
    renderAt('/workspaces/w1/settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Sami' }));
    expect(screen.queryByRole('button', { name: 'Remove Nour' })).not.toBeInTheDocument();
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/workspaces/w1/members/u2',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });

  it('lets an admin turn on the public page and shows its link', async () => {
    const routes: Record<string, Reply> = {
      'GET /api/auth/me': [200, { user: nour }],
      'GET /api/workspaces/w1': workspaceReply('admin'),
      'PUT /api/workspaces/w1/public-link': [200, { publicToken: 'abc' }],
    };
    mockApi(routes);
    renderAt('/workspaces/w1/settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    routes['GET /api/workspaces/w1'] = workspaceReply('admin', 'abc');
    expect(await screen.findByLabelText('Public link')).toHaveValue(
      `${window.location.origin}/public/abc`,
    );
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled();
  });

  it('hides the controls from a member', async () => {
    mockApi({
      'GET /api/auth/me': [200, { user: sami }],
      'GET /api/workspaces/w1': workspaceReply('member'),
    });
    renderAt('/workspaces/w1/settings');
    expect(await screen.findByText(/Only workspace admins/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument();
  });
});

describe('public page', () => {
  it('answers without a login, and names the source without a link', async () => {
    const source = { number: 1, fileName: 'hours.pdf', page: 3, heading: null };
    const answer = {
      route: 'EARLY_EXIT',
      searchMs: 1,
      content: 'At nine [1].',
      citations: [source],
    };
    const messages = [
      { id: 'm1', role: 'user', content: 'When?', citations: [], route: null, searchMs: null },
      { id: 'm2', role: 'assistant', ...answer },
    ];
    const done = JSON.stringify({ conversationId: null, messages });
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/chat')
        ? new Response(`event: done\ndata: ${done}\n\n`)
        : new Response(JSON.stringify({ workspace: { name: 'City Hospital' } })),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/public/abc');
    expect(await screen.findByRole('heading', { name: 'Ask City Hospital' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'When?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('1. hours.pdf, page 3')).toBeInTheDocument();
    expect(screen.getByText('When?')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/public/abc',
      '/api/public/abc/chat',
    ]);
  });

  it('says when the link does not work', async () => {
    mockApi({ 'GET /api/public/old': [404, { error: 'This page was turned off' }] });
    renderAt('/public/old');
    expect(await screen.findByRole('alert')).toHaveTextContent('turned off');
  });
});
