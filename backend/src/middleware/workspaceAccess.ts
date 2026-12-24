import type { Request, RequestHandler } from 'express';
import type { Types } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import { objectIdSchema } from '../lib/validation.js';
import { MembershipModel, type Role } from '../models/membership.js';
import { currentUser } from './auth.js';

export interface WorkspaceAccess {
  workspaceId: Types.ObjectId;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    access?: WorkspaceAccess;
  }
}

/**
 * People outside the workspace get 404, not 403, so they cannot find out which workspaces exist.
 */
async function loadAccess(req: Request): Promise<WorkspaceAccess> {
  const id = objectIdSchema.safeParse(req.params.id);
  const membership = id.success
    ? await MembershipModel.findOne({ workspaceId: id.data, userId: currentUser(req).id })
    : null;
  if (!membership) throw new HttpError(404, 'Workspace not found');
  req.access = { workspaceId: membership.workspaceId, role: membership.role };
  return req.access;
}

/** Any role, **visitors included**. Only for asking questions: the rest uses `requireMember`. */
export const requireAccess: RequestHandler = async (req, _res, next) => {
  await loadAccess(req);
  next();
};

/** Members and admins. The normal guard of a `/workspaces/:id` route. */
export const requireMember: RequestHandler = async (req, _res, next) => {
  const { role } = await loadAccess(req);
  if (role === 'visitor') throw new HttpError(403, 'Visitors can only ask questions');
  next();
};

/** Place after `requireMember`. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (workspaceAccess(req).role !== 'admin') {
    throw new HttpError(403, 'Only workspace admins can do this');
  }
  next();
};

/** The checked workspace id and role. Use this id in queries, never the raw URL parameter. */
export function workspaceAccess(req: { access?: WorkspaceAccess }): WorkspaceAccess {
  if (!req.access) throw new HttpError(404, 'Workspace not found');
  return req.access;
}
