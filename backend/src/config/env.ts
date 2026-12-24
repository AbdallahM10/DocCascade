import dotenv from 'dotenv';
import { z } from 'zod';

// Local dev: read backend/.env if present, else the root .env. In Docker, real env vars win.
dotenv.config({ path: ['.env', '../.env'], quiet: true });

/**
 * All environment variables the API reads, validated once at startup.
 * If something is missing or wrong, the process fails fast with a clear message.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27018/docmind'),
  SEARCH_URL: z.string().url().default('http://localhost:8000'),
  INTERNAL_API_KEY: z.string().min(1).default('change-me-internal-key'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  COOKIE_SECURE: z.stringbool().default(false),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(20),
  PUBLIC_DAILY_LIMIT: z.coerce.number().int().min(0).default(50),
  PUBLIC_DAILY_LIMIT_PER_IP: z.coerce.number().int().min(0).default(15),

  LLM_PROVIDER: z.enum(['ollama', 'groq', 'gemini']).default('groq'),
  OLLAMA_URL: z.url().default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().min(1).default('llama3.1:8b'),
  GROQ_API_KEY: z.string().trim().default(''),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
  GEMINI_API_KEY: z.string().trim().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-flash-latest'),
});

export type Env = z.infer<typeof envSchema>;

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment variables:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const env: Env = parsed.data;
