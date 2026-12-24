import { Schema, model, type Types } from 'mongoose';

/**
 * - `admin`: manages people, approves and deletes any document.
 * - `member`: reads and uploads documents (an admin approves them), deletes their own.
 * - `visitor`: only asks questions. Cannot see the documents or the people.
 */
export const ROLES = ['admin', 'member', 'visitor'] as const;
export type Role = (typeof ROLES)[number];

export interface Membership {
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: Role;
}

const membershipSchema = new Schema<Membership>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ROLES, required: true },
});

// One membership per user per workspace. Also serves the access check on every request.
membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
// Serves "list my workspaces".
membershipSchema.index({ userId: 1 });

export const MembershipModel = model<Membership>('Membership', membershipSchema);
