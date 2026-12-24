import { Schema, model, type Types } from 'mongoose';

/** `pending`: uploaded by a member, not indexed until an admin approves it. */
export const DOCUMENT_STATUSES = ['pending', 'processing', 'ready', 'failed'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Named DocumentRecord because `Document` is already a browser and Mongoose type. */
export interface DocumentRecord {
  workspaceId: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Null for Word files, which have no fixed pages. */
  pageCount: number | null;
  status: DocumentStatus;
  /** Why processing failed, in words the user can understand. */
  error: string | null;
  createdAt: Date;
}

const documentSchema = new Schema<DocumentRecord>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    pageCount: { type: Number, default: null },
    status: { type: String, enum: DOCUMENT_STATUSES, default: 'processing' },
    error: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

documentSchema.index({ workspaceId: 1, createdAt: -1 });

export const DocumentModel = model<DocumentRecord>('Document', documentSchema);
