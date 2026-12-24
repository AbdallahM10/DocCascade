import { Schema, model, type Types } from 'mongoose';

export interface Workspace {
  name: string;
  ownerId: Types.ObjectId;
  /** The secret part of the public link. Missing when the public page is off. */
  publicToken?: string;
  createdAt: Date;
}

const workspaceSchema = new Schema<Workspace>(
  {
    name: { type: String, required: true, trim: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    publicToken: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Serves the public page. Sparse: workspaces without a link are not in the index.
workspaceSchema.index({ publicToken: 1 }, { unique: true, sparse: true });

export const WorkspaceModel = model<Workspace>('Workspace', workspaceSchema);
