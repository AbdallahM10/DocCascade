import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';

export const SESSION_COOKIE = 'doccascade_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

export interface SessionConfig {
  jwtSecret: string;
  /** Send the cookie over HTTPS only. Must be true on any public deployment. */
  cookieSecure: boolean;
}

function cookieOptions(config: SessionConfig): CookieOptions {
  return {
    httpOnly: true, // JavaScript cannot read it, so an XSS bug cannot steal the session
    sameSite: 'lax', // other sites cannot send it with POST/DELETE (CSRF protection)
    secure: config.cookieSecure,
    path: '/',
  };
}

export function startSession(res: Response, userId: string, config: SessionConfig): void {
  const token = jwt.sign({}, config.jwtSecret, {
    subject: userId,
    expiresIn: SESSION_SECONDS,
    algorithm: 'HS256',
  });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), maxAge: SESSION_SECONDS * 1000 });
}

export function endSession(res: Response, config: SessionConfig): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(config));
}

/** Returns the user id, or null when the token is missing, changed or expired. */
export function readSession(token: unknown, config: SessionConfig): string | null {
  if (typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    return typeof payload === 'object' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}
