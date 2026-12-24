import type { Types } from 'mongoose';
import { HttpError } from '../lib/errors.js';
import type { SearchResult, SearchService } from '../lib/searchClient.js';
import { ChunkModel } from '../models/chunk.js';
import { DocumentModel } from '../models/document.js';
import { QueryLogModel } from '../models/queryLog.js';

export const TOP_K = 5;

/** A chunk found by the search, with what the user needs to check it. */
export interface Passage {
  chunkId: string;
  documentId: string;
  fileName: string;
  page: number | null;
  heading: string | null;
  text: string;
}

export interface WorkspaceSearch {
  route: SearchResult['route'];
  searchMs: number;
  passages: Passage[];
  /** The QueryLog record, so the time of the answer can be added later. */
  logId: Types.ObjectId;
}

/** Searches one workspace, loads the passages from MongoDB and logs the query. */
export async function searchWorkspace(
  search: SearchService,
  workspaceId: Types.ObjectId,
  userId: string | null,
  query: string,
): Promise<WorkspaceSearch> {
  let result: SearchResult;
  try {
    result = await search.search({ workspaceId: workspaceId.toString(), query, topK: TOP_K });
  } catch (err) {
    console.error('Search failed:', err);
    throw new HttpError(503, 'Search is not available right now. Please try again in a moment.');
  }

  const passages = await loadPassages(
    workspaceId,
    result.results.map((r) => r.chunkId),
  );
  const log = await QueryLogModel.create({
    workspaceId,
    userId,
    query,
    route: result.route,
    routerTelemetry: result.telemetry,
    timings: result.timings,
    topChunkIds: passages.map((p) => p.chunkId),
  });
  return {
    route: result.route,
    searchMs: result.timings.totalSearchMs,
    passages,
    logId: log._id,
  };
}

/**
 * Keeps the order of `chunkIds`. The workspace is checked again here, so even a wrong
 * answer from the search service cannot show another team's text.
 */
async function loadPassages(workspaceId: Types.ObjectId, chunkIds: string[]): Promise<Passage[]> {
  const chunks = await ChunkModel.find({ _id: { $in: chunkIds }, workspaceId });
  const documents = await DocumentModel.find({
    _id: { $in: chunks.map((c) => c.documentId) },
    workspaceId,
  });
  const fileNames = new Map(documents.map((d) => [d.id as string, d.fileName]));
  const byId = new Map(chunks.map((c) => [c._id, c]));

  return chunkIds.flatMap((chunkId) => {
    const chunk = byId.get(chunkId);
    const documentId = chunk?.documentId.toString();
    const fileName = documentId && fileNames.get(documentId);
    // Skip chunks whose document was deleted a moment ago.
    if (!chunk || !documentId || !fileName) return [];
    const { page, heading, text } = chunk;
    return [{ chunkId, documentId, fileName, page, heading, text }];
  });
}
