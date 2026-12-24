import mongoose, { type HydratedDocument, type Types } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import { deleteFile, readFile, saveFile } from '../lib/fileStore.js';
import { UnreadableDocumentError, type SearchService } from '../lib/searchClient.js';
import { ChunkModel } from '../models/chunk.js';
import { DocumentModel, type DocumentRecord } from '../models/document.js';

export interface NewDocument {
  workspaceId: Types.ObjectId;
  uploadedBy: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
  /** Stored but not indexed until `approve` is called. */
  needsApproval: boolean;
}

/** Stores, processes and deletes documents, keeping MongoDB and the search index in step. */
export class DocumentService {
  /** Documents are processed one after the other, so many uploads cannot overload the server. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly search: SearchService) {}

  /** Saves the file and returns at once. Processing, if allowed, continues in the background. */
  async create(input: NewDocument): Promise<HydratedDocument<DocumentRecord>> {
    const { data, needsApproval, ...fields } = input;
    const _id = new mongoose.Types.ObjectId();
    // The file goes first: a document that exists always has its file.
    await saveFile(_id, input.fileName, data);
    try {
      const document = await DocumentModel.create({
        _id,
        ...fields,
        sizeBytes: data.length,
        status: needsApproval ? 'pending' : 'processing',
      });
      if (!needsApproval) this.enqueue(_id);
      return document;
    } catch (err) {
      await deleteFile(_id);
      throw err;
    }
  }

  /** Starts processing a pending document. Only the first of two approvals at once succeeds. */
  async approve(document: HydratedDocument<DocumentRecord>): Promise<void> {
    const approved = await DocumentModel.findOneAndUpdate(
      { _id: document._id, status: 'pending' },
      { status: 'processing' },
    );
    if (!approved) throw new HttpError(409, 'This document is not waiting for approval');
    this.enqueue(document._id);
  }

  /** Continues documents that were still processing when the server last stopped. */
  async resume(): Promise<void> {
    const unfinished = await DocumentModel.find({ status: 'processing' }).sort({ createdAt: 1 });
    for (const document of unfinished) this.enqueue(document._id);
  }

  async delete(document: HydratedDocument<DocumentRecord>): Promise<void> {
    if (document.status === 'pending') {
      // Nothing is indexed yet. The status is checked again, in case an admin approves it right now.
      const deleted = await DocumentModel.findOneAndDelete({
        _id: document._id,
        status: 'pending',
      });
      if (!deleted) throw new HttpError(409, 'This document has just changed. Try again.');
      await deleteFile(document._id);
      return;
    }
    // Otherwise processing could add chunks back after they were deleted.
    if (document.status === 'processing') {
      throw new HttpError(409, 'This document is still being processed. Try again in a moment.');
    }
    // The document record goes last: if a step fails, the user still sees it and can retry.
    await this.search.deleteDocument(document.workspaceId.toString(), document.id);
    await ChunkModel.deleteMany({ documentId: document._id });
    await deleteFile(document._id);
    await DocumentModel.deleteOne({ _id: document._id });
  }

  private enqueue(id: Types.ObjectId): void {
    this.queue = this.queue
      .then(() => this.process(id))
      .catch((err: unknown) => console.error(`Document ${id.toString()}:`, err));
  }

  private async process(id: Types.ObjectId): Promise<void> {
    const document = await DocumentModel.findOne({ _id: id, status: 'processing' });
    if (!document) return;
    try {
      const { pageCount, chunks } = await this.search.indexDocument({
        workspaceId: document.workspaceId.toString(),
        documentId: document.id,
        fileName: document.fileName,
        data: await readFile(id),
      });
      // Clear chunks of an earlier attempt that was interrupted.
      await ChunkModel.deleteMany({ documentId: id });
      await ChunkModel.insertMany(
        chunks.map(({ chunkId, ...chunk }) => ({
          _id: chunkId,
          documentId: id,
          workspaceId: document.workspaceId,
          ...chunk,
        })),
      );
      await DocumentModel.updateOne({ _id: id }, { status: 'ready', pageCount });
    } catch (err) {
      const readable = err instanceof UnreadableDocumentError;
      if (!readable) console.error(`Processing document ${document.id} failed:`, err);
      await DocumentModel.updateOne(
        { _id: id },
        {
          status: 'failed',
          error: readable
            ? err.message
            : 'Something went wrong while processing. Delete the document and upload it again.',
        },
      );
    }
  }
}
