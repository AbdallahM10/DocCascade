import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFile } from '../src/lib/fileStore.js';
import {
  UnreadableDocumentError,
  type IndexRequest,
  type IndexResult,
} from '../src/lib/searchClient.js';
import { ChunkModel } from '../src/models/chunk.js';
import { DocumentModel } from '../src/models/document.js';
import { MAX_UPLOAD_BYTES } from '../src/routes/documents.js';
import { DocumentService } from '../src/services/documents.js';
import { connectTestDb, dropTestDb, noopSearch, registerUser, testApp } from './helpers/app.js';

/** Two one-page chunks, like the real service returns for a two-page PDF. */
async function twoPages({ documentId }: IndexRequest): Promise<IndexResult> {
  const chunk = { paragraph: null, charStart: 0, charEnd: 4, heading: null };
  return {
    pageCount: 2,
    chunks: [
      { ...chunk, chunkId: `${documentId}_0`, order: 0, text: 'One.', page: 1 },
      { ...chunk, chunkId: `${documentId}_1`, order: 1, text: 'Two.', page: 2 },
    ],
  };
}

const search = {
  ...noopSearch,
  indexDocument: vi.fn(twoPages),
  deleteDocument: vi.fn(async () => {}),
};
const app = testApp({ documents: new DocumentService(search) });
const PDF = Buffer.from('%PDF-1.7 test file');

type TestUser = Awaited<ReturnType<typeof registerUser>>;
let member: TestUser;
let outsider: TestUser;
let workspaceId: string;
let url: string;

beforeAll(async () => {
  await connectTestDb('documents');
  member = await registerUser(app, 'Member');
  outsider = await registerUser(app, 'Outsider');
  const res = await member.agent.post('/api/workspaces').send({ name: 'Clinic' }).expect(201);
  workspaceId = res.body.workspace.id;
  url = `/api/workspaces/${workspaceId}/documents`;
});
afterAll(dropTestDb);
beforeEach(() => {
  search.indexDocument.mockReset().mockImplementation(twoPages);
  search.deleteDocument.mockReset().mockResolvedValue(undefined);
});

async function uploadFile(name = 'guide.pdf', data = PDF): Promise<string> {
  const res = await member.agent.post(url).attach('file', data, name).expect(202);
  expect(res.body.document.status).toBe('processing');
  return res.body.document.id as string;
}

async function waitForStatus(id: string, status: string) {
  return vi.waitFor(async () => {
    const res = await member.agent.get(url).expect(200);
    const document = res.body.documents.find((d: { id: string }) => d.id === id);
    expect(document?.status).toBe(status);
    return document;
  });
}

const fileCount = (id: string) =>
  mongoose.connection.collection('files.files').countDocuments({
    _id: new mongoose.Types.ObjectId(id),
  });

describe('uploading', () => {
  it('goes from processing to ready and stores chunks with page numbers', async () => {
    const id = await uploadFile();
    const document = await waitForStatus(id, 'ready');
    expect(document).toMatchObject({ fileName: 'guide.pdf', pageCount: 2, error: null });
    const chunks = await ChunkModel.find({ documentId: id }).sort({ order: 1 });
    expect(chunks.map((c) => [c.id, c.page, c.workspaceId.toString()])).toEqual([
      [`${id}_0`, 1, workspaceId],
      [`${id}_1`, 2, workspaceId],
    ]);
    expect(search.indexDocument.mock.calls[0]?.[0].data.equals(PDF)).toBe(true);
  });

  it('shows why an unreadable file failed, but hides internal errors', async () => {
    search.indexDocument.mockRejectedValueOnce(
      new UnreadableDocumentError('This PDF has no text.'),
    );
    const scan = await waitForStatus(await uploadFile(), 'failed');
    expect(scan.error).toBe('This PDF has no text.');

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.indexDocument.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5'));
    const crash = await waitForStatus(await uploadFile(), 'failed');
    expect(crash.error).toContain('Something went wrong');
    expect(crash.error).not.toContain('10.0.0.5');
    log.mockRestore();
  });

  it('rejects other file types, including a renamed one', async () => {
    await member.agent.post(url).attach('file', Buffer.from('hi'), 'notes.txt').expect(415);
    await member.agent.post(url).attach('file', Buffer.from('MZ..'), 'virus.pdf').expect(415);
    await member.agent.post(url).expect(400);
  });

  it('rejects files over 20 MB', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(MAX_UPLOAD_BYTES)]);
    await member.agent.post(url).attach('file', big, 'big.pdf').expect(413);
  });

  it('resumes documents left unfinished by a restart', async () => {
    const _id = new mongoose.Types.ObjectId();
    await saveFile(_id, 'left.pdf', PDF);
    await DocumentModel.create({
      _id,
      workspaceId,
      uploadedBy: member.id,
      fileName: 'left.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    await new DocumentService(search).resume();
    await waitForStatus(_id.toString(), 'ready');
  });
});

describe('downloading', () => {
  it('returns the same bytes and keeps a non-English file name', async () => {
    const id = await uploadFile('Procédures دليل.pdf');
    await waitForStatus(id, 'ready');
    const res = await member.agent.get(`/api/documents/${id}/file`).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(decodeURIComponent(res.headers['content-disposition'] ?? '')).toBe(
      "inline; filename*=UTF-8''Procédures دليل.pdf",
    );
    expect((res.body as Buffer).equals(PDF)).toBe(true);
  });
});

describe('reading one passage', () => {
  it('returns its text to members only, and only through its own document', async () => {
    const [id, other] = [await uploadFile(), await uploadFile()];
    await waitForStatus(id, 'ready');
    await waitForStatus(other, 'ready');
    const res = await member.agent.get(`/api/documents/${id}/passages/${id}_1`).expect(200);
    expect(res.body.passage).toEqual({ text: 'Two.', page: 2, heading: null });
    await outsider.agent.get(`/api/documents/${id}/passages/${id}_1`).expect(404);
    await member.agent.get(`/api/documents/${id}/passages/${other}_1`).expect(404);
  });
});

describe('deleting', () => {
  it('removes the document, its chunks, its file and its index entry', async () => {
    const id = await uploadFile();
    await waitForStatus(id, 'ready');
    await member.agent.delete(`${url}/${id}`).expect(204);
    expect(search.deleteDocument).toHaveBeenCalledWith(workspaceId, id);
    expect(await DocumentModel.countDocuments({ _id: id })).toBe(0);
    expect(await ChunkModel.countDocuments({ documentId: id })).toBe(0);
    expect(await fileCount(id)).toBe(0);
    await member.agent.delete(`${url}/${id}`).expect(404);
  });

  it('refuses while the document is processing', async () => {
    let finish = () => {};
    search.indexDocument.mockImplementationOnce(async (request) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return twoPages(request);
    });
    const id = await uploadFile();
    await vi.waitFor(() => expect(search.indexDocument).toHaveBeenCalled());
    await member.agent.delete(`${url}/${id}`).expect(409);
    finish();
    await waitForStatus(id, 'ready');
  });

  it('keeps the document when the search service fails, so the user can retry', async () => {
    const id = await uploadFile();
    await waitForStatus(id, 'ready');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.deleteDocument.mockRejectedValueOnce(new Error('down'));
    await member.agent.delete(`${url}/${id}`).expect(500);
    log.mockRestore();
    expect(await ChunkModel.countDocuments({ documentId: id })).toBe(2);
    await member.agent.delete(`${url}/${id}`).expect(204);
  });
});

describe('access', () => {
  it('hides everything from people outside the workspace', async () => {
    const id = await uploadFile();
    await waitForStatus(id, 'ready');
    await outsider.agent.get(url).expect(404);
    await outsider.agent.post(url).attach('file', PDF, 'x.pdf').expect(404);
    await outsider.agent.get(`/api/documents/${id}/file`).expect(404);
    await outsider.agent.delete(`${url}/${id}`).expect(404);
  });

  it("cannot delete another workspace's document through one's own workspace", async () => {
    const id = await uploadFile();
    await waitForStatus(id, 'ready');
    const own = await outsider.agent.post('/api/workspaces').send({ name: 'Mine' }).expect(201);
    const ownUrl = `/api/workspaces/${own.body.workspace.id}/documents`;
    await outsider.agent.delete(`${ownUrl}/${id}`).expect(404);
    expect(await DocumentModel.countDocuments({ _id: id })).toBe(1);
  });
});
