import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import mongoose, { type Types } from 'mongoose';

/**
 * Uploaded files live in MongoDB (GridFS), under the id of their document.
 * No server disk is needed, so files survive a restart on hosts with temporary disks.
 */
function bucket() {
  const { db } = mongoose.connection;
  if (!db) throw new Error('MongoDB is not connected');
  return new mongoose.mongo.GridFSBucket(db, { bucketName: 'files' });
}

export async function saveFile(id: Types.ObjectId, name: string, data: Buffer): Promise<void> {
  await pipeline([data], bucket().openUploadStreamWithId(id, name));
}

export function openFile(id: Types.ObjectId): Readable {
  return bucket().openDownloadStream(id);
}

export async function readFile(id: Types.ObjectId): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of openFile(id)) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Does nothing when the file is already gone, so a delete can be retried. */
export async function deleteFile(id: Types.ObjectId): Promise<void> {
  const files = bucket();
  if ((await files.find({ _id: id }).limit(1).toArray()).length > 0) await files.delete(id);
}
