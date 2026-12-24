import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { readSseData } from '../lib/sse.js';
import { LlmError, type GenerateOptions, type LlmMessage, type LlmProvider } from './provider.js';

export interface OpenAiCompatibleConfig {
  /** Shown in error messages and logs. */
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Extra request fields that only this provider understands. */
  extraBody?: Record<string, unknown>;
}

const chunkSchema = z.object({
  choices: z
    .array(z.object({ delta: z.object({ content: z.string().nullish() }).optional() }))
    .default([]),
});

const TIMEOUT_MS = 3 * 60_000;
/** Free plans have small limits per minute. Waiting this long is better than an error. */
const MAX_WAIT_SECONDS = 30;

/**
 * Ollama, Groq and Gemini all accept the OpenAI chat format, so one client serves the three.
 * Only the address, the key and the model name change (see ./index.ts).
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  constructor(private readonly config: OpenAiCompatibleConfig) {}

  async *generateStream(messages: LlmMessage[], options: GenerateOptions): AsyncGenerator<string> {
    const { name } = this.config;
    let res = await this.request(messages, options);
    const wait = Number(res.headers.get('retry-after') ?? NaN);
    if (res.status === 429 && wait <= MAX_WAIT_SECONDS) {
      await res.body?.cancel();
      await sleep(wait * 1000, undefined, { signal: options.signal });
      res = await this.request(messages, options);
    }

    if (!res.ok || !res.body) {
      console.error(`${name} returned ${res.status}:`, (await res.text()).slice(0, 500));
      throw new LlmError(errorMessage(name, res.status));
    }
    for await (const data of readSseData(res.body)) {
      if (data === '[DONE]') return;
      const content = chunkSchema.parse(JSON.parse(data)).choices[0]?.delta?.content;
      if (content) yield content;
    }
  }

  private async request(messages: LlmMessage[], options: GenerateOptions): Promise<Response> {
    const { name, baseUrl, model, apiKey, extraBody } = this.config;
    try {
      return await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          temperature: 0.1, // stay close to the passages
          max_tokens: options.maxTokens,
          ...extraBody,
        }),
        signal: AbortSignal.any([options.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
    } catch (err) {
      if (options.signal.aborted) throw err;
      console.error(`${name} is unreachable:`, err);
      throw new LlmError(`Could not reach the AI service (${name}). Please try again.`);
    }
  }
}

function errorMessage(name: string, status: number): string {
  if (status === 429) return 'The AI service is busy or its free limit is reached. Wait a minute.';
  if (status === 401 || status === 403) return `The ${name} API key is not valid.`;
  if (status === 404) return `The AI model was not found on ${name}. Check the model name.`;
  return `The AI service (${name}) had a problem. Please try again.`;
}
