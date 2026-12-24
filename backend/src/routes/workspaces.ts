import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, isDuplicateKeyError } from '../lib/errors.js';
import { emailSchema, nameSchema, objectIdSchema } from '../lib/validation.js';
import { currentUser } from '../middleware/auth.js';
import {
  requireAccess,
  requireAdmin,
  requireMember,
  workspaceAccess,
} from '../middleware/workspaceAccess.js';
import { MembershipModel, ROLES } from '../models/membership.js';
import { toPublicUser, UserModel } from '../models/user.js';
import { WorkspaceModel } from '../models/workspace.js';

const createSchema = z.object({ name: nameSchema });
const addMemberSchema = z.object({ email: emailSchema, role: z.enum(ROLES).default('member') });

/** Mounted after `requireAuth`, so every route here has a logged-in user. */
export function workspacesRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const memberships = await MembershipModel.find({ userId: currentUser(req).id });
    const roles = new Map(memberships.map((m) => [m.workspaceId.toString(), m.role]));
    const workspaces = await WorkspaceModel.find({
      _id: { $in: memberships.map((m) => m.workspaceId) },
    }).sort({ createdAt: -1 });
    res.json({
      workspaces: workspaces.map((w) => ({ id: w.id, name: w.name, role: roles.get(w.id) })),
    });
  });

  router.post('/', async (req, res) => {
    const { name } = createSchema.parse(req.body);
    const userId = currentUser(req).id;
    const workspace = await WorkspaceModel.create({ name, ownerId: userId });
    try {
      await MembershipModel.create({ workspaceId: workspace._id, userId, role: 'admin' });
    } catch (err) {
      // Never leave a workspace that nobody can open.
      await WorkspaceModel.deleteOne({ _id: workspace._id });
      throw err;
    }
    res.status(201).json({ workspace: { id: workspace.id, name: workspace.name, role: 'admin' } });
  });

  router.get('/:id', requireAccess, async (req, res) => {
    const { workspaceId, role } = workspaceAccess(req);
    const [workspace, memberships] = await Promise.all([
      WorkspaceModel.findById(workspaceId),
      MembershipModel.find({ workspaceId }),
    ]);
    if (!workspace) throw new HttpError(404, 'Workspace not found');
    const details = { id: workspace.id, name: workspace.name, role };
    // Visitors come from outside: they must not get the team's names and emails.
    if (role === 'visitor') {
      res.json({ workspace: details, members: [] });
      return;
    }

    const roles = new Map(memberships.map((m) => [m.userId.toString(), m.role]));
    const users = await UserModel.find({ _id: { $in: memberships.map((m) => m.userId) } }).sort({
      name: 1,
    });
    res.json({
      workspace: details,
      // Only admins get the link: they decide who receives it.
      ...(role === 'admin' && { publicToken: workspace.publicToken ?? null }),
      members: users.map((u) => ({
        ...toPublicUser(u),
        role: roles.get(u.id),
        isOwner: workspace.ownerId.equals(u._id),
      })),
    });
  });

  router.post('/:id/members', requireMember, requireAdmin, async (req, res) => {
    const { email, role } = addMemberSchema.parse(req.body);
    const { workspaceId } = workspaceAccess(req);
    const user = await UserModel.findOne({ email });
    if (!user) {
      throw new HttpError(
        404,
        'No DocCascade account uses this email. Ask them to register first.',
      );
    }
    try {
      await MembershipModel.create({ workspaceId, userId: user._id, role });
    } catch (err) {
      if (isDuplicateKeyError(err)) throw new HttpError(409, 'This person is already a member');
      throw err;
    }
    res.status(201).json({ member: { ...toPublicUser(user), role, isOwner: false } });
  });

  router.delete('/:id/members/:userId', requireMember, requireAdmin, async (req, res) => {
    const { workspaceId } = workspaceAccess(req);
    const userId = objectIdSchema.safeParse(req.params.userId);
    if (!userId.success) throw new HttpError(404, 'Member not found');

    // The owner stays, so a workspace always has at least one admin.
    if (await WorkspaceModel.exists({ _id: workspaceId, ownerId: userId.data })) {
      throw new HttpError(400, 'The workspace owner cannot be removed');
    }
    const { deletedCount } = await MembershipModel.deleteOne({ workspaceId, userId: userId.data });
    if (deletedCount === 0) throw new HttpError(404, 'Member not found');
    res.status(204).end();
  });

  // Turns the public page on. Calling it again keeps the same link.
  router.put('/:id/public-link', requireMember, requireAdmin, async (req, res) => {
    const _id = workspaceAccess(req).workspaceId;
    await WorkspaceModel.updateOne(
      { _id, publicToken: { $exists: false } },
      { publicToken: randomBytes(16).toString('base64url') }, // 128 random bits: not guessable
    );
    const workspace = await WorkspaceModel.findById(_id);
    res.json({ publicToken: workspace?.publicToken ?? null });
  });

  // The old link stops working for good: turning the page on again makes a new one.
  router.delete('/:id/public-link', requireMember, requireAdmin, async (req, res) => {
    const _id = workspaceAccess(req).workspaceId;
    await WorkspaceModel.updateOne({ _id }, { $unset: { publicToken: 1 } });
    res.status(204).end();
  });

  return router;
}
