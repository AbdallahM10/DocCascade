import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleProvider } from '../src/llm/openAiCompatible.js';
import { LlmError } from '../src/llm/provider.js';

const provider = new OpenAiCompatibleProvider({
  name: 'Groq',
  baseUrl: 'https://llm.test/v1',
  apiKey: 'secret-key',
  model: 'some-model',
  extraBody: { reasoning_effort: 'low' },
});

async function collect(signal = new AbortController().signal): Promise<string[]> {
  const tokens: string[] = [];
  const stream = provider.generateStream([{ role: 'user', content: 'Hi' }], {
    maxTokens: 50,
    signal,
  });
  for await (const token of stream) tokens.push(token);
  return tokens;
}

/** A response whose bytes arrive in pieces of `size`, cutting lines and characters. */
function streamed(text: string, size: number): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      },
    }),
  );
}

const delta = (content: string | null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

afterEach(() => vi.unstubAllGlobals());

describe('OpenAiCompatibleProvider', () => {
  it('yields tokens even when the network cuts lines and characters', async () => {
    const body = `${delta(null)}${delta('Café ')}${delta('دواء')}data: {"choices":[]}\n\ndata: [DONE]\n\n`;
    const fetchMock = vi.fn<typeof fetch>(async () => streamed(body, 7));
    vi.stubGlobal('fetch', fetchMock);
    expect(await collect()).toEqual(['Café ', 'دواء']);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://llm.test/v1/chat/completions');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer secret-key' });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'some-model',
      stream: true,
      max_tokens: 50,
      reasoning_effort: 'low',
    });
  });

  it.each([
    [429, 'limit'],
    [401, 'key is not valid'],
    [404, 'model name'],
    [500, 'had a problem'],
  ])('explains HTTP %i without leaking details', async (status, message) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('org_123 internal detail', { status }));
    const error = await collect().catch((e: unknown) => e);
    log.mockRestore();
    expect(error).toBeInstanceOf(LlmError);
    expect((error as Error).message).toContain(message);
    expect((error as Error).message).not.toContain('org_123');
  });

  it('explains when the service cannot be reached', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(collect()).rejects.toThrow('Could not reach');
    log.mockRestore();
  });
});
