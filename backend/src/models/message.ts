import { Schema, model, type Types } from 'mongoose';
import type { SearchResult } from '../lib/searchClient.js';

/** A source the answer refers to as [number]. */
export interface Citation {
  number: number;
  chunkId: string;
  documentId: string;
  fileName: string;
  page: number | null;
  heading: string | null;
  /** The part of the passage that supports the answer. The viewer highlights it. */
  snippet: string;
}

export interface Message {
  conversationId: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  /** Answers only: which way the search went, and how long it took. */
  route: SearchResult['route'] | null;
  searchMs: number | null;
  createdAt: Date;
}

const messageSchema = new Schema<Message>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    citations: [
      new Schema<Citation>(
        {
          number: { type: Number, required: true },
          chunkId: { type: String, required: true },
          documentId: { type: String, required: true },
          fileName: { type: String, required: true },
          page: { type: Number, default: null },
          heading: { type: String, default: null },
          snippet: { type: String, required: true },
        },
        { _id: false },
      ),
    ],
    route: { type: String, enum: ['EARLY_EXIT', 'ESCALATE', null], default: null },
    searchMs: { type: Number, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ conversationId: 1, _id: 1 });

export const MessageModel = model<Message>('Message', messageSchema);
