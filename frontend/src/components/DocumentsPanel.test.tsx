import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentInfo } from '../lib/api';
import { createQueryClient } from '../lib/queryClient';
import DocumentsPanel from './DocumentsPanel';

function doc(overrides: Partial<DocumentInfo>): DocumentInfo {
  return {
    id: 'd1',
    fileName: 'guide.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    pageCount: 14,
    status: 'ready',
    error: null,
    createdAt: '2026-01-01T00:00:00Z',
    uploadedBy: 'Sara',
    canDelete: true,
    ...overrides,
  };
}

/** Each GET returns the next list; the last one repeats. */
function mockLists(...lists: DocumentInfo[][]) {
  let call = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE' || url.endsWith('/approve'))
      return new Response(null, { status: 204 });
    const documents = lists[Math.min(call++, lists.length - 1)];
    return new Response(JSON.stringify({ documents }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Fakes the browser's upload request with one fixed answer. */
function mockUpload(status: number, body: unknown) {
  const send = vi.fn();
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      upload = {};
      status = status;
      responseText = JSON.stringify(body);
      onload = () => {};
      open = vi.fn();
      send = (form: FormData) => {
        send(form);
        setTimeout(() => this.onload());
      };
    },
  );
  return send;
}

function renderPanel(isAdmin = true) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <DocumentsPanel workspaceId="w1" isAdmin={isAdmin} />
    </QueryClientProvider>,
  );
}

function chooseFile(file: File) {
  fireEvent.change(screen.getByLabelText('Upload documents'), { target: { files: [file] } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DocumentsPanel', () => {
  it('uploads a file and follows it from processing to ready', async () => {
    mockLists([], [doc({ status: 'processing', pageCount: null })], [doc({})]);
    const send = mockUpload(202, {});
    renderPanel();
    expect(await screen.findByText(/No documents yet/)).toBeInTheDocument();

    chooseFile(new File(['%PDF-'], 'guide.pdf'));
    expect(await screen.findByText('Processing…')).toBeInTheDocument();
    expect((send.mock.calls[0]?.[0] as FormData).get('file')).toBeInstanceOf(File);
    expect(screen.getByRole('button', { name: 'Delete guide.pdf' })).toBeDisabled();
    expect(await screen.findByText('Ready', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText(/14 pages/)).toBeInTheDocument();
  });

  it('shows the server message when an upload is refused', async () => {
    mockLists([]);
    mockUpload(415, { error: 'Only PDF and Word (.docx) files are supported' });
    renderPanel();
    chooseFile(new File(['x'], 'notes.txt'));
    expect(await screen.findByRole('alert')).toHaveTextContent('notes.txt: Only PDF and Word');
  });

  it('refuses files over 20 MB without sending them', async () => {
    mockLists([]);
    const send = mockUpload(202, {});
    renderPanel();
    const big = new File(['x'], 'big.pdf');
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    chooseFile(big);
    expect(await screen.findByRole('alert')).toHaveTextContent('larger than 20 MB');
    expect(send).not.toHaveBeenCalled();
  });

  it('shows why a document failed', async () => {
    mockLists([doc({ status: 'failed', pageCount: null, error: 'This PDF has no text.' })]);
    renderPanel();
    expect(await screen.findByText('This PDF has no text.')).toBeInTheDocument();
  });

  it('lets an admin approve or reject a waiting document', async () => {
    const waiting = doc({ status: 'pending', pageCount: null });
    const fetchMock = mockLists([waiting], [doc({})]);
    renderPanel();
    expect(await screen.findByText(/1 document is waiting for your approval/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject guide.pdf' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve guide.pdf' }));
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspaces/w1/documents/d1/approve',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('gives a member no approve button, and no delete button for the files of others', async () => {
    const mine = doc({ status: 'pending' });
    mockLists([mine, doc({ id: 'd2', fileName: 'other.pdf', canDelete: false })]);
    renderPanel(false);
    expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete guide.pdf' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Delete other.pdf' })).not.toBeInTheDocument();
  });

  it('deletes a document after confirmation', async () => {
    const fetchMock = mockLists([doc({})], []);
    vi.stubGlobal('confirm', () => true);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete guide.pdf' }));
    await waitFor(() => expect(screen.getByText(/No documents yet/)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspaces/w1/documents/d1',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
