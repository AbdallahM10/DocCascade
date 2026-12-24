import { Schema, model, type Types } from 'mongoose';
import type { SearchResult } from '../lib/searchClient.js';

/** One record per question: which route the search took and how long each stage lasted. */
export interface QueryLog {
  workspaceId: Types.ObjectId;
  /** Null for questions from the public page, where nobody is logged in. */
  userId: Types.ObjectId | null;
  query: string;
  route: SearchResult['route'];
  /** What the router saw. Null when the workspace had no documents. */
  routerTelemetry: SearchResult['telemetry'];
  /** `llmMs` is added when the answer is finished. */
  timings: SearchResult['timings'] & { llmMs: number | null };
  topChunkIds: string[];
  createdAt: Date;
}

const optionalNumber = { type: Number, default: null };

const queryLogSchema = new Schema<QueryLog>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    query: { type: String, required: true },
    route: { type: String, enum: ['EARLY_EXIT', 'ESCALATE'], required: true },
    routerTelemetry: {
      type: new Schema(
        {
          s1: Number,
          s2: Number,
          gap: Number,
          maxIdf: Number,
          coverage: Number,
          decision: String,
        },
        { _id: false },
      ),
      default: null,
    },
    timings: {
      loadMs: { type: Number, required: true },
      bm25Ms: { type: Number, required: true },
      denseMs: optionalNumber,
      spladeMs: optionalNumber,
      fusionMs: optionalNumber,
      totalSearchMs: { type: Number, required: true },
      llmMs: optionalNumber,
    },
    topChunkIds: { type: [String], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

queryLogSchema.index({ workspaceId: 1, createdAt: -1 });
// Serves the daily limit of the public page.
queryLogSchema.index({ userId: 1, createdAt: -1 });

export const QueryLogModel = model<QueryLog>('QueryLog', queryLogSchema);
