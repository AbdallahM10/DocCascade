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
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/docmind'),
  SEARCH_URL: z.string().url().default('http://localhost:8000'),
  INTERNAL_API_KEY: z.string().min(1).default('change-me-internal-key'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
});

export type Env = z.infer<typeof envSchema>;

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment variables:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const env: Env = parsed.data;
