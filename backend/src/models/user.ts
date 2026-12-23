import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export interface User {
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

const userSchema = new Schema<User>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // select: false keeps the hash out of every query that does not ask for it.
    passwordHash: { type: String, required: true, select: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const UserModel = model<User>('User', userSchema);

/** The only user fields that ever leave the API. */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export function toPublicUser(
  user: HydratedDocument<User> | (Pick<User, 'name' | 'email'> & { _id: Types.ObjectId }),
): PublicUser {
  return { id: user._id.toString(), name: user.name, email: user.email };
}
