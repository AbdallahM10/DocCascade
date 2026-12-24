import { Schema, model, type Types } from 'mongoose';

/** Conversations are private to the user who started them, even inside a workspace. */
export interface Conversation {
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  createdAt: Date;
}

const conversationSchema = new Schema<Conversation>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

conversationSchema.index({ workspaceId: 1, userId: 1, createdAt: -1 });

export const ConversationModel = model<Conversation>('Conversation', conversationSchema);
