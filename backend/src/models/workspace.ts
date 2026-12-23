import { Schema, model, type Types } from 'mongoose';

export interface Workspace {
  name: string;
  ownerId: Types.ObjectId;
  createdAt: Date;
}

const workspaceSchema = new Schema<Workspace>(
  {
    name: { type: String, required: true, trim: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const WorkspaceModel = model<Workspace>('Workspace', workspaceSchema);
