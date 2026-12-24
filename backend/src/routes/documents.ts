import { Router } from 'express';
import multer from 'multer';
import type { HydratedDocument } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import { openFile } from '../lib/fileStore.js';
import { detectMimeType, PDF_MIME } from '../lib/fileType.js';
import { objectIdSchema } from '../lib/validation.js';
import { currentUser } from '../middleware/auth.js';
import { requireMember, workspaceAccess } from '../middleware/workspaceAccess.js';
import { ChunkModel } from '../models/chunk.js';
import { DocumentModel, type DocumentRecord } from '../models/document.js';
import { MembershipModel } from '../models/membership.js';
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

/** Routes under /workspaces/:id/documents. Mounted after `requireAuth`. */
export function workspaceDocumentsRouter(documents: DocumentService): Router {
  const router = Router();

  router.get('/:id/documents', requireMember, async (req, res) => {
    const { workspaceId } = workspaceAccess(req);
    const found = await DocumentModel.find({ workspaceId }).sort({ createdAt: -1 });
    res.json({ documents: found.map(toPublicDocument) });
  });

  // requireMember runs before multer, so strangers cannot make the server read 20 MB.
  router.post('/:id/documents', requireMember, upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload');
    const fileName = req.file.originalname.trim();
    if (fileName.length > 255) throw new HttpError(400, 'The file name is too long');
    const mimeType = detectMimeType(fileName, req.file.buffer);
    if (!mimeType) throw new HttpError(415, 'Only PDF and Word (.docx) files are supported');

    const document = await documents.create({
      workspaceId: workspaceAccess(req).workspaceId,
      uploadedBy: currentUser(req).id,
      fileName,
      mimeType,
      data: req.file.buffer,
    });
    res.status(202).json({ document: toPublicDocument(document) });
  });

  router.delete('/:id/documents/:docId', requireMember, async (req, res) => {
    const docId = objectIdSchema.safeParse(req.params.docId);
    const { workspaceId } = workspaceAccess(req);
    const document = docId.success
      ? await DocumentModel.findOne({ _id: docId.data, workspaceId })
      : null;
    if (!document) throw new HttpError(404, 'Document not found');
    await documents.delete(document);
    res.status(204).end();
  });

  return router;
}

/** The document, if it exists and the user belongs to its workspace. Otherwise 404. */
async function findReadableDocument(id: unknown, userId: string) {
  const docId = objectIdSchema.safeParse(id);
  const document = docId.success ? await DocumentModel.findById(docId.data) : null;
  const isMember =
    document !== null &&
    (await MembershipModel.exists({ workspaceId: document.workspaceId, userId }));
  if (!document || !isMember) throw new HttpError(404, 'Document not found');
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
