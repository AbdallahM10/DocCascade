import type { Types } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import type { SearchService } from '../lib/searchClient.js';
import { LlmError, type LlmProvider } from '../llm/provider.js';
import { ConversationModel } from '../models/conversation.js';
import { MessageModel } from '../models/message.js';
import { QueryLogModel } from '../models/queryLog.js';
import { finishAnswer, normalizeBrackets } from './citations.js';
import { buildPrompt, NOT_FOUND_ANSWER } from './prompt.js';
import { searchWorkspace } from './search.js';

const MAX_ANSWER_TOKENS = 1024;
const TITLE_LENGTH = 80;

export interface AskInput {
  workspaceId: Types.ObjectId;
  /** Null on the public page: the answer is sent but the conversation is not saved. */
  userId: string | null;
  question: string;
  /** Empty for the first question of a new conversation. */
  conversationId?: string | undefined;
  signal: AbortSignal;
}

export class ChatService {
  constructor(
    private readonly search: SearchService,
    private readonly llm: LlmProvider,
  ) {}

  /** Searches first, so problems there are normal HTTP errors, before any streaming starts. */
  async prepare(input: AskInput) {
    const { workspaceId, userId, question, conversationId } = input;
    if (
      conversationId &&
      !(await ConversationModel.exists({ _id: conversationId, workspaceId, userId }))
    ) {
      throw new HttpError(404, 'Conversation not found');
    }
    const found = await searchWorkspace(this.search, workspaceId, userId, question);
    return {
      /** Everything the page needs to show the sources while the answer is being written. */
      sources: {
        route: found.route,
        searchMs: found.searchMs,
        sources: found.passages.map(({ text: _text, ...source }, i) => ({
          number: i + 1,
          ...source,
        })),
      },
      answer: (onToken: (text: string) => void) => this.answer(input, found, onToken),
    };
  }

  private async answer(
    input: AskInput,
    found: Awaited<ReturnType<typeof searchWorkspace>>,
    onToken: (text: string) => void,
  ) {
    const raw = await this.generate(input, found, onToken);
    const { content, citations } = finishAnswer(raw, found.passages);
    if (!content) throw new LlmError('The AI returned an empty answer. Please try again.');

    // Saved only now, so a failed question leaves no half-finished conversation behind.
    const { userId } = input;
    const conversationId = userId === null ? null : await this.conversationFor(input, userId);
    const messages = [
      new MessageModel({ conversationId, role: 'user', content: input.question }),
      new MessageModel({
        conversationId,
        role: 'assistant',
        content,
        citations,
        route: found.route,
        searchMs: found.searchMs,
      }),
    ];
    if (conversationId) await MessageModel.create(messages, { ordered: true });
    return { conversationId, messages };
  }

  private async conversationFor(input: AskInput, userId: string): Promise<string> {
    if (input.conversationId) return input.conversationId;
    const conversation = await ConversationModel.create({
      workspaceId: input.workspaceId,
      userId,
      title: input.question.slice(0, TITLE_LENGTH),
    });
    return conversation.id as string;
  }

  private async generate(
    input: AskInput,
    found: Awaited<ReturnType<typeof searchWorkspace>>,
    onToken: (text: string) => void,
  ): Promise<string> {
    // Nothing to read means nothing to answer: do not let the model try.
    if (found.passages.length === 0) return NOT_FOUND_ANSWER;

    const started = performance.now();
    let text = '';
    const stream = this.llm.generateStream(buildPrompt(input.question, found.passages), {
      maxTokens: MAX_ANSWER_TOKENS,
      signal: input.signal,
    });
    for await (const token of stream) {
      text += token;
      onToken(normalizeBrackets(token));
    }
    const llmMs = Math.round(performance.now() - started);
    await QueryLogModel.updateOne({ _id: found.logId }, { 'timings.llmMs': llmMs });
    return text;
  }
}
