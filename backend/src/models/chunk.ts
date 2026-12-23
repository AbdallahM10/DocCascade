import { Schema, model, type Types } from 'mongoose';

export interface Chunk {
  /** `<documentId>_<order>`, chosen by the search service, so both sides use the same id. */
  _id: string;
  documentId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  order: number;
  text: string;
  /** PDF page number, starting at 1. Null for Word files. */
  page: number | null;
  /** Word paragraph index, starting at 0. Null for PDFs. */
  paragraph: number | null;
  charStart: number;
  charEnd: number;
  heading: string | null;
}

const chunkSchema = new Schema<Chunk>({
  _id: { type: String, required: true },
  documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  order: { type: Number, required: true },
  text: { type: String, required: true },
  page: { type: Number, default: null },
  paragraph: { type: Number, default: null },
  charStart: { type: Number, required: true },
  charEnd: { type: Number, required: true },
  heading: { type: String, default: null },
});

chunkSchema.index({ documentId: 1, order: 1 });

export const ChunkModel = model<Chunk>('Chunk', chunkSchema);
