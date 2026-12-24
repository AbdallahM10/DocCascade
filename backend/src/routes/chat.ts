import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { HydratedDocument } from 'mongoose';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import { EventStream } from '../lib/sse.js';
import { objectIdSchema } from '../lib/validation.js';
import { LlmError } from '../llm/provider.js';
import { currentUser } from '../middleware/auth.js';
import { requireAccess, workspaceAccess } from '../middleware/workspaceAccess.js';
import { ConversationModel } from '../models/conversation.js';
import { MembershipModel, type Role } from '../models/membership.js';
import { MessageModel, type Message } from '../models/message.js';
import type { AskInput, ChatService } from '../services/chat.js';

export const questionSchema = z
  .string()
  .trim()
  .min(1, 'Type a question')
  .max(1000, 'The question must be 1000 characters or fewer');

const chatSchema = z.object({
  question: questionSchema,
  conversationId: objectIdSchema.optional(),
});

/** Visitors get the name and page of a source, but not its text or the ids to open it. */
function toPublicMessage(message: HydratedDocument<Message>, viewer: Role) {
  const { id, role, content, route, searchMs, createdAt } = message;
  const citations =
    viewer === 'visitor'
      ? message.citations.map(({ number, fileName, page, heading }) => ({
          number,
          fileName,
          page,
          heading,
        }))
      : message.citations;
  return { id, role, content, citations, route, searchMs, createdAt };
}

/**
 * Answers with Server-Sent Events: `sources` once, then many `token`, then `done` or `error`.
 * Problems found before the first event are normal JSON errors.
 */
export async function streamAnswer(
  res: Response,
  chat: ChatService,
  input: Omit<AskInput, 'signal'>,
  viewer: Role,
): Promise<void> {
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const { sources, answer } = await chat.prepare({ ...input, signal: abort.signal });

  const events = new EventStream(res);
  // The list also names documents that the answer will not use, so visitors do not get it.
  events.send('sources', viewer === 'visitor' ? { ...sources, sources: [] } : sources);
  try {
    const result = await answer((text) => events.send('token', { text }));
    events.send('done', {
      conversationId: result.conversationId,
      messages: result.messages.map((message) => toPublicMessage(message, viewer)),
    });
  } catch (err) {
    if (abort.signal.aborted) return; // the user left: nobody is listening
    if (!(err instanceof LlmError)) console.error('Answering failed:', err);
    const message = err instanceof LlmError ? err.message : 'Something went wrong. Try again.';
    events.send('error', { error: message });
  }
  events.end();
}

/** Routes under /workspaces/:id. Mounted after `requireAuth`. */
export function workspaceChatRouter(chat: ChatService): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    keyGenerator: (req) => currentUser(req).id,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many questions. Please wait a minute.' },
  });

  router.post('/:id/chat', limiter, requireAccess, async (req, res) => {
    const { question, conversationId } = chatSchema.parse(req.body);
    const { workspaceId, role } = workspaceAccess(req);
    const userId = currentUser(req).id;
    await streamAnswer(res, chat, { workspaceId, userId, question, conversationId }, role);
  });

  router.get('/:id/conversations', requireAccess, async (req, res) => {
    const conversations = await ConversationModel.find({
      workspaceId: workspaceAccess(req).workspaceId,
      userId: currentUser(req).id,
    })
      .sort({ createdAt: -1 })
      .limit(50);
    res.json({
      conversations: conversations.map(({ id, title, createdAt }) => ({ id, title, createdAt })),
    });
  });

  return router;
}

/** GET /conversations/:id/messages */
export function conversationsRouter(): Router {
  const router = Router();

  router.get('/:id/messages', async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id);
    const userId = currentUser(req).id;
    const conversation = id.success
      ? await ConversationModel.findOne({ _id: id.data, userId })
      : null;
    // Someone removed from the workspace also loses the answers based on its documents.
    const membership =
      conversation &&
      (await MembershipModel.findOne({ workspaceId: conversation.workspaceId, userId }));
    if (!conversation || !membership) throw new HttpError(404, 'Conversation not found');

    const messages = await MessageModel.find({ conversationId: conversation._id }).sort({ _id: 1 });
    res.json({ messages: messages.map((message) => toPublicMessage(message, membership.role)) });
  });

  return router;
}
