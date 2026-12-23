import type { RequestHandler } from 'express';
import { HttpError } from '../lib/errors.js';
import { readSession, SESSION_COOKIE, type SessionConfig } from '../lib/session.js';
import { toPublicUser, UserModel, type PublicUser } from '../models/user.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: PublicUser;
  }
}

/** Rejects the request with 401 unless it carries a valid session of an existing user. */
export function requireAuth(config: SessionConfig): RequestHandler {
  return async (req, _res, next) => {
    const userId = readSession(req.cookies?.[SESSION_COOKIE], config);
    const user = userId ? await UserModel.findById(userId) : null;
    if (!user) throw new HttpError(401, 'Please log in');
    req.user = toPublicUser(user);
    next();
  };
}

/** The logged-in user. Only call it in routes placed after `requireAuth`. */
export function currentUser(req: { user?: PublicUser }): PublicUser {
  if (!req.user) throw new HttpError(401, 'Please log in');
  return req.user;
}
