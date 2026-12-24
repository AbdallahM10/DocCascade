import type { Env } from '../config/env.js';
import { OpenAiCompatibleProvider } from './openAiCompatible.js';
import { LlmError, type LlmProvider } from './provider.js';

/** Used when a key is missing: the rest of the app works, and questions get a clear message. */
function notConfigured(name: string, variable: string): LlmProvider {
  console.warn(`${variable} is empty: questions cannot be answered until it is set in .env`);
  return {
    // eslint-disable-next-line require-yield -- it always fails before the first token
    async *generateStream() {
      throw new LlmError(`The AI is not set up yet: ${variable} for ${name} is missing in .env.`);
    },
  };
}

/** Builds the provider chosen by LLM_PROVIDER. */
export function createLlm(env: Env): LlmProvider {
  switch (env.LLM_PROVIDER) {
    case 'ollama':
      return new OpenAiCompatibleProvider({
        name: 'Ollama',
        baseUrl: `${env.OLLAMA_URL}/v1`,
        model: env.OLLAMA_MODEL,
      });
    case 'groq':
      if (!env.GROQ_API_KEY) return notConfigured('Groq', 'GROQ_API_KEY');
      return new OpenAiCompatibleProvider({
        name: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: env.GROQ_API_KEY,
        model: env.GROQ_MODEL,
        // gpt-oss models think before they answer. Little thinking is enough here, and faster.
        extraBody: env.GROQ_MODEL.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {},
      });
    case 'gemini':
      if (!env.GEMINI_API_KEY) return notConfigured('Gemini', 'GEMINI_API_KEY');
      return new OpenAiCompatibleProvider({
        name: 'Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
      });
  }
}
