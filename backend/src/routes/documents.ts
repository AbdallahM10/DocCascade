import { Router, type Request } from 'express';
import multer from 'multer';
import type { HydratedDocument } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import { openFile } from '../lib/fileStore.js';
import { detectMimeType, PDF_MIME } from '../lib/fileType.js';
import { objectIdSchema } from '../lib/validation.js';
import { currentUser } from '../middleware/auth.js';
import {
  requireAdmin,
  requireMember,
  workspaceAccess,
  type WorkspaceAccess,
} from '../middleware/workspaceAccess.js';
import { ChunkModel } from '../models/chunk.js';
import { DocumentModel, type DocumentRecord } from '../models/document.js';
import { MembershipModel } from '../models/membership.js';
import { UserModel } from '../models/user.js';
import type { DocumentService } from '../services/documents.js';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 },
  defParamCharset: 'utf8', // file names in Arabic, French…
});

function toPublicDocument(document: HydratedDocument<DocumentRecord>) {
  const { id, fileName, mimeType, sizeBytes, pageCount, status, error, createdAt } = document;
  return { id, fileName, mimeType, sizeBytes, pageCount, status, error, createdAt };
}

type Viewer = Pick<WorkspaceAccess, 'role'> & { userId: string };

const isUploader = (document: DocumentRecord, viewer: Viewer) =>
  document.uploadedBy.toString() === viewer.userId;

/** Admins delete any document, members only what they uploaded. */
const canDelete = (document: DocumentRecord, viewer: Viewer) =>
  viewer.role === 'admin' || (viewer.role === 'member' && isUploader(document, viewer));

/** Visitors read no document. A pending one is seen only by its uploader and the admins. */
const canRead = (document: DocumentRecord, viewer: Viewer) =>
  viewer.role === 'admin' ||
  (viewer.role === 'member' && (document.status !== 'pending' || isUploader(document, viewer)));

/** The document of `/:id/documents/:docId`, if this user may see it. Otherwise 404. */
async function findInWorkspace(req: Request) {
  const docId = objectIdSchema.safeParse(req.params.docId);
  const { workspaceId, role } = workspaceAccess(req);
  const viewer = { role, userId: currentUser(req).id };
  const document = docId.success
    ? await DocumentModel.findOne({ _id: docId.data, workspaceId })
    : null;
  if (!document || !canRead(document, viewer)) throw new HttpError(404, 'Document not found');
  return { document, viewer };
}

/** Routes under /workspaces/:id/documents. Mounted after `requireAuth`. */
export function workspaceDocumentsRouter(documents: DocumentService): Router {
  const router = Router();

  router.get('/:id/documents', requireMember, async (req, res) => {
    const { workspaceId, role } = workspaceAccess(req);
    const viewer = { role, userId: currentUser(req).id };
    const all = await DocumentModel.find({ workspaceId }).sort({ createdAt: -1 });
    const visible = all.filter((document) => canRead(document, viewer));
    const uploaders = await UserModel.find({ _id: { $in: visible.map((d) => d.uploadedBy) } });
    const names = new Map(uploaders.map((user) => [user.id as string, user.name]));
    res.json({
      documents: visible.map((document) => ({
        ...toPublicDocument(document),
        uploadedBy: names.get(document.uploadedBy.toString()) ?? null,
        canDelete: canDelete(document, viewer),
      })),
    });
  });

  // requireMember runs before multer, so strangers cannot make the server read 20 MB.
  router.post('/:id/documents', requireMember, upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload');
    const fileName = req.file.originalname.trim();
    if (fileName.length > 255) throw new HttpError(400, 'The file name is too long');
    const mimeType = detectMimeType(fileName, req.file.buffer);
    if (!mimeType) throw new HttpError(415, 'Only PDF and Word (.docx) files are supported');

    const { workspaceId, role } = workspaceAccess(req);
    const document = await documents.create({
      workspaceId,
      uploadedBy: currentUser(req).id,
      fileName,
      mimeType,
      data: req.file.buffer,
      needsApproval: role !== 'admin',
    });
    res.status(202).json({ document: toPublicDocument(document) });
  });

  // To refuse a document, an admin deletes it.
  router.post('/:id/documents/:docId/approve', requireMember, requireAdmin, async (req, res) => {
    const { document } = await findInWorkspace(req);
    await documents.approve(document);
    res.status(204).end();
  });

  router.delete('/:id/documents/:docId', requireMember, async (req, res) => {
    const { document, viewer } = await findInWorkspace(req);
    if (!canDelete(document, viewer)) {
      throw new HttpError(403, 'You can only delete documents that you uploaded');
    }
    await documents.delete(document);
    res.status(204).end();
  });

  return router;
}

/** The document, if it exists and the user may read it. Otherwise 404. */
async function findReadableDocument(id: unknown, userId: string) {
  const docId = objectIdSchema.safeParse(id);
  const document = docId.success ? await DocumentModel.findById(docId.data) : null;
  const membership =
    document && (await MembershipModel.findOne({ workspaceId: document.workspaceId, userId }));
  if (!document || !membership || !canRead(document, { role: membership.role, userId })) {
    throw new HttpError(404, 'Document not found');
  }
  return document;
}

/** Routes under /documents, for the source viewer and downloads. */
export function documentFilesRouter(): Router {
  const router = Router();

  router.get('/:docId/file', async (req, res, next) => {
    const document = await findReadableDocument(req.params.docId, currentUser(req).id);

    // PDFs open in the browser; Word files download.
    const disposition = document.mimeType === PDF_MIME ? 'inline' : 'attachment';
    const encodedName = encodeURIComponent(document.fileName).replace(/['()*]/g, (c) => {
      return `%${c.charCodeAt(0).toString(16).toUpperCase()}`;
    });
    res.set({
      'Content-Type': document.mimeType,
      'Content-Length': String(document.sizeBytes),
      'Content-Disposition': `${disposition}; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-cache',
    });
    const file = openFile(document._id);
    file.on('error', next);
    res.on('close', () => file.destroy());
    file.pipe(res);
  });

  // Browsers cannot display Word files, so the viewer shows the text of the passage instead.
  router.get('/:docId/passages/:chunkId', async (req, res) => {
    const document = await findReadableDocument(req.params.docId, currentUser(req).id);
    const chunk = await ChunkModel.findOne({ _id: req.params.chunkId, documentId: document._id });
    if (!chunk) throw new HttpError(404, 'Passage not found');
    res.json({ passage: { text: chunk.text, page: chunk.page, heading: chunk.heading } });
  });

  return router;
}
