import bcrypt from 'bcrypt';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { HttpError, isDuplicateKeyError } from '../lib/errors.js';
import { endSession, startSession, type SessionConfig } from '../lib/session.js';
import { emailSchema, nameSchema } from '../lib/validation.js';
import { currentUser, requireAuth } from '../middleware/auth.js';
import { toPublicUser, UserModel } from '../models/user.js';

const BCRYPT_ROUNDS = 12;

const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    // bcrypt silently ignores everything after 72 bytes, so reject longer passwords.
    .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long'),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(200),
});

export interface AuthConfig extends SessionConfig {
  /** Login and register attempts allowed per IP address every 15 minutes. */
  authRateLimit: number;
}

export function authRouter(config: AuthConfig): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.authRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in a few minutes.' },
  });

  // Compared against when the email is unknown, so both cases take the same time
  // and response times do not reveal which emails have an account.
  const dummyHash = bcrypt.hash('no-such-user', BCRYPT_ROUNDS);

  router.post('/register', limiter, async (req, res) => {
    const { name, email, password } = registerSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    try {
      const user = await UserModel.create({ name, email, passwordHash });
      startSession(res, user.id, config);
      res.status(201).json({ user: toPublicUser(user) });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new HttpError(409, 'An account with this email already exists');
      }
      throw err;
    }
  });

  router.post('/login', limiter, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await UserModel.findOne({ email }).select('+passwordHash');
    const matches = await bcrypt.compare(password, user?.passwordHash ?? (await dummyHash));
    if (!user || !matches) throw new HttpError(401, 'Wrong email or password');
    startSession(res, user.id, config);
    res.json({ user: toPublicUser(user) });
  });

  router.post('/logout', (_req, res) => {
    endSession(res, config);
    res.status(204).end();
  });

  router.get('/me', requireAuth(config), (req, res) => {
    res.json({ user: currentUser(req) });
  });

  return router;
}
