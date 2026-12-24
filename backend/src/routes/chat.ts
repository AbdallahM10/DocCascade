import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { HydratedDocument } from 'mongoose';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import { EventStream } from '../lib/sse.js';
import { objectIdSchema } from '../lib/validation.js';
import { LlmError } from '../llm/provider.js';
import { currentUser } from '../middleware/auth.js';
import { requireMember, workspaceAccess } from '../middleware/workspaceAccess.js';
import { ConversationModel } from '../models/conversation.js';
import { MembershipModel } from '../models/membership.js';
import { MessageModel, type Message } from '../models/message.js';
import type { ChatService } from '../services/chat.js';

const chatSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Type a question')
    .max(1000, 'The question must be 1000 characters or fewer'),
  conversationId: objectIdSchema.optional(),
});

function toPublicMessage(message: HydratedDocument<Message>) {
  const { id, role, content, citations, route, searchMs, createdAt } = message;
  return { id, role, content, citations, route, searchMs, createdAt };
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

  /**
   * Answers with Server-Sent Events: `sources` once, then many `token`, then `done` or `error`.
   * Problems found before the first event are normal JSON errors.
   */
  router.post('/:id/chat', limiter, requireMember, async (req, res) => {
    const { question, conversationId } = chatSchema.parse(req.body);
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const prepared = await chat.prepare({
      workspaceId: workspaceAccess(req).workspaceId,
      userId: currentUser(req).id,
      question,
      conversationId,
      signal: abort.signal,
    });

    const events = new EventStream(res);
    events.send('sources', prepared.sources);
    try {
      const result = await prepared.answer((text) => events.send('token', { text }));
      events.send('done', {
        conversationId: result.conversationId,
        messages: result.messages.map(toPublicMessage),
      });
    } catch (err) {
      if (abort.signal.aborted) return; // the user left: nobody is listening
      if (!(err instanceof LlmError)) console.error('Answering failed:', err);
      const message = err instanceof LlmError ? err.message : 'Something went wrong. Try again.';
      events.send('error', { error: message });
    }
    events.end();
  });

  router.get('/:id/conversations', requireMember, async (req, res) => {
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
    const isMember =
      conversation !== null &&
      (await MembershipModel.exists({ workspaceId: conversation.workspaceId, userId }));
    if (!conversation || !isMember) throw new HttpError(404, 'Conversation not found');

    const messages = await MessageModel.find({ conversationId: conversation._id }).sort({ _id: 1 });
    res.json({ messages: messages.map(toPublicMessage) });
  });

  return router;
}
