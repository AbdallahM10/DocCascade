import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Citation } from '../lib/api';
import { createQueryClient } from '../lib/queryClient';
import ChatPanel from './ChatPanel';

// jsdom cannot draw PDFs. The highlight itself is tested in lib/highlight.test.ts.
vi.mock('./PdfPage', () => ({
  default: (props: { url: string; page: number; snippet: string }) => (
    <p>
      PDF {props.url} p{props.page}: {props.snippet}
    </p>
  ),
}));

const pdf: Citation = {
  number: 1,
  chunkId: 'd1_0',
  documentId: 'd1',
  fileName: 'guide.pdf',
  page: 14,
  heading: null,
  snippet: 'Stop the drug at once.',
};
const word = { ...pdf, number: 2, chunkId: 'd2_0', documentId: 'd2', fileName: 'rules.docx' };
const citations = [pdf, { ...word, page: null, heading: 'Allergies' }];
const question = { id: 'm1', role: 'user', content: 'Allergy?', citations: [] };
const answer = { id: 'm2', role: 'assistant', content: 'Stop the drug [1]. Tell HR [2].' };
const saved = [question, { ...answer, citations, route: 'EARLY_EXIT', searchMs: 0.4 }];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A chat response that the test writes to, one event at a time. */
function openStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  const write = (text: string) => controller.enqueue(new TextEncoder().encode(text));
  return {
    response: new Response(body),
    write,
    send: (event: string, data: unknown) =>
      write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    close: () => controller.close(),
  };
}

function setup(chat: () => Response, conversations: unknown[] = [], messages: unknown[] = saved) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith('/chat')) return chat();
    if (url.endsWith('/conversations')) return json({ conversations });
    if (url.endsWith('/messages')) return json({ messages });
    if (url.includes('/passages/')) {
      return json({ passage: { text: 'Before. Stop the drug at once. After.' } });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ChatPanel workspaceId="w1" />
    </QueryClientProvider>,
  );
  return fetchMock;
}

function ask(text = 'Allergy?') {
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('asking', () => {
  it('shows the sources, then the text as it arrives, then clickable citations', async () => {
    const stream = openStream();
    setup(() => stream.response);
    ask();
    expect(await screen.findByText('Searching your documents…')).toBeInTheDocument();
    stream.send('sources', { route: 'EARLY_EXIT', searchMs: 0.4, sources: [pdf] });
    expect(await screen.findByText('Reading guide.pdf…')).toBeInTheDocument();

    stream.write('event: token\ndata: {"te'); // an event cut in two by the network
    stream.write('xt":"Stop the drug [1]"}\n\n');
    expect(await screen.findByText(/Stop the drug/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source 1' })).toBeDisabled();
    expect(screen.getByText('Route: fast · <1 ms')).toBeInTheDocument();

    stream.send('done', { conversationId: 'c1', messages: saved });
    const chip = await screen.findByRole('button', { name: 'Source 1: guide.pdf, page 14' });
    fireEvent.click(chip);
    expect(
      await screen.findByText('PDF /api/documents/d1/file p14: Stop the drug at once.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows the reason of a failure and keeps the question for another try', async () => {
    const stream = openStream();
    setup(() => stream.response);
    ask();
    stream.send('token', { text: 'Half an ans' });
    stream.send('error', { error: 'The AI service is busy.' });
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI service is busy.');
    expect(screen.queryByText(/Half an ans/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Question')).toHaveValue('Allergy?');
  });

  it('says when the connection is lost or the server refuses', async () => {
    const stream = openStream();
    setup(() => stream.response);
    ask();
    stream.close();
    expect(await screen.findByRole('alert')).toHaveTextContent('connection was lost');

    cleanup();
    setup(() => json({ error: 'Too many questions. Please wait a minute.' }, 429));
    ask();
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many questions');
  });

  it('can be stopped', async () => {
    const stream = openStream();
    const fetchMock = setup(() => stream.response);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/chat'));
    expect(call?.[1]?.signal?.aborted).toBe(true);
  });
});

describe('saved conversations', () => {
  it('warns about an answer without a source, but not about "not found"', async () => {
    const plain = { ...answer, citations: [], route: 'ESCALATE', searchMs: 20 };
    const notFound = { ...plain, id: 'm3', content: "I couldn't find this in your documents." };
    const messages = [{ ...plain, content: 'Something.' }, notFound];
    setup(() => json({}), [{ id: 'c1', title: 'Old' }], messages);
    fireEvent.change(await screen.findByLabelText('Conversation'), { target: { value: 'c1' } });
    expect(await screen.findByText(/couldn't find this/)).toBeInTheDocument();
    expect(screen.getAllByText(/gave no source/)).toHaveLength(1);
  });

  it('names the source without a link when the server does not allow opening it', async () => {
    const { number, fileName, page, heading } = pdf;
    const forVisitor = { ...answer, content: 'Stop the drug [1].' };
    const messages = [
      {
        ...forVisitor,
        citations: [{ number, fileName, page, heading }],
        route: null,
        searchMs: null,
      },
    ];
    setup(() => json({}), [{ id: 'c1', title: 'Old' }], messages);
    fireEvent.change(await screen.findByLabelText('Conversation'), { target: { value: 'c1' } });
    expect(await screen.findByText('1. guide.pdf, page 14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source 1: guide.pdf, page 14' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '1. guide.pdf, page 14' })).not.toBeInTheDocument();
  });

  it('opens one, shows a Word passage, and continues it', async () => {
    const stream = openStream();
    const fetchMock = setup(() => stream.response, [{ id: 'c1', title: 'Allergy?' }]);
    fireEvent.change(await screen.findByLabelText('Conversation'), { target: { value: 'c1' } });

    fireEvent.click(await screen.findByRole('button', { name: '2. rules.docx, Allergies' }));
    const highlighted = await screen.findByText('Stop the drug at once.', { selector: 'mark' });
    expect(highlighted.parentElement).toHaveTextContent('Before. Stop the drug at once. After.');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    ask('And then?');
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/chat'));
    expect(call?.[1]?.body).toBe('{"question":"And then?","conversationId":"c1"}');
  });
});
