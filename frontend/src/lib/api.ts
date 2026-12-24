import { readEvents } from './sse';

/** A failed API call, with the server's message and any per-field messages. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function send(
  path: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  // A proxy error page is not JSON, so a failed parse must not hide the real problem.
  const problem = (await res.json().catch(() => null)) as {
    error?: string;
    fields?: Record<string, string>;
  } | null;
  const message = problem?.error ?? 'Something went wrong. Please try again.';
  return new ApiError(res.status, message, problem?.fields);
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await send(path, method, body);
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---- Health ----

export type ServiceStatus = 'ok' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  services: { api: ServiceStatus; mongo: ServiceStatus; search: ServiceStatus };
}

/**
 * GET /api/health. A 503 still has a useful JSON body (which service is down),
 * so we read the body for both 200 and 503.
 */
export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (res.status !== 200 && res.status !== 503) {
    throw new Error(`Health check failed (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

// ---- Auth ----

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Credentials {
  email: string;
  password: string;
}

/** The logged-in user, or null when nobody is logged in. */
export async function fetchMe(): Promise<User | null> {
  try {
    return (await request<{ user: User }>('/auth/me')).user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export const login = async (input: Credentials) =>
  (await request<{ user: User }>('/auth/login', 'POST', input)).user;

export const register = async (input: Credentials & { name: string }) =>
  (await request<{ user: User }>('/auth/register', 'POST', input)).user;

export const logout = () => request<void>('/auth/logout', 'POST');

// ---- Workspaces ----

/** Visitors can only ask questions. */
export type Role = 'admin' | 'member' | 'visitor';

export interface Workspace {
  id: string;
  name: string;
  role: Role;
}

export interface Member extends User {
  role: Role;
  isOwner: boolean;
}

export interface WorkspaceDetails {
  workspace: Workspace;
  /** Empty for visitors, who may not see the team. */
  members: Member[];
  /** Admins only. Null when the public page is off. */
  publicToken?: string | null;
}

export const fetchWorkspaces = async () =>
  (await request<{ workspaces: Workspace[] }>('/workspaces')).workspaces;

export const createWorkspace = async (name: string) =>
  (await request<{ workspace: Workspace }>('/workspaces', 'POST', { name })).workspace;

export const fetchWorkspace = (id: string) =>
  request<WorkspaceDetails>(`/workspaces/${encodeURIComponent(id)}`);

export const addMember = (id: string, input: { email: string; role: Role }) =>
  request<{ member: Member }>(`/workspaces/${encodeURIComponent(id)}/members`, 'POST', input);

export const removeMember = (id: string, userId: string) =>
  request<void>(`/workspaces/${encodeURIComponent(id)}/members/${userId}`, 'DELETE');

const publicLinkPath = (id: string) => `/workspaces/${encodeURIComponent(id)}/public-link`;

export const turnOnPublicPage = (id: string) =>
  request<{ publicToken: string }>(publicLinkPath(id), 'PUT');

export const turnOffPublicPage = (id: string) => request<void>(publicLinkPath(id), 'DELETE');

// ---- Public page (no login) ----

export const fetchPublicPage = async (token: string) =>
  (await request<{ workspace: { name: string } }>(`/public/${encodeURIComponent(token)}`))
    .workspace;

// ---- Documents ----

/** `pending`: uploaded by a member, and an admin has not approved it yet. */
export type DocumentStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface DocumentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  error: string | null;
  createdAt: string;
  /** The person's name. Null if the account no longer exists. */
  uploadedBy: string | null;
  canDelete: boolean;
}

const documentsPath = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents`;

export const fetchDocuments = async (workspaceId: string) =>
  (await request<{ documents: DocumentInfo[] }>(documentsPath(workspaceId))).documents;

export const deleteDocument = (workspaceId: string, documentId: string) =>
  request<void>(`${documentsPath(workspaceId)}/${documentId}`, 'DELETE');

export const approveDocument = (workspaceId: string, documentId: string) =>
  request<void>(`${documentsPath(workspaceId)}/${documentId}/approve`, 'POST');

export const documentFileUrl = (documentId: string) => `/api/documents/${documentId}/file`;

/** Uploads one file. Uses XMLHttpRequest because `fetch` cannot report upload progress. */
export function uploadDocument(
  workspaceId: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${documentsPath(workspaceId)}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = 'Upload failed. Please try again.';
      try {
        message = (JSON.parse(xhr.responseText) as { error?: string }).error ?? message;
      } catch {
        // A proxy error page is not JSON: keep the default message.
      }
      reject(new ApiError(xhr.status, message));
    };
    xhr.onerror = () =>
      reject(new ApiError(0, 'Could not reach the server. Check your connection and try again.'));
    const form = new FormData();
    form.set('file', file);
    xhr.send(form);
  });
}

/** The text around a citation. Used for Word files, which browsers cannot display. */
export const fetchPassage = async (documentId: string, chunkId: string) =>
  (
    await request<{ passage: { text: string } }>(
      `/documents/${documentId}/passages/${encodeURIComponent(chunkId)}`,
    )
  ).passage;

// ---- Chat ----

/** EARLY_EXIT: the fast search was enough. ESCALATE: the full search ran. */
export type SearchRoute = 'EARLY_EXIT' | 'ESCALATE';

/** Where an answer comes from. Visitors get only this, so they cannot open the source. */
export interface SourceName {
  number: number;
  fileName: string;
  page: number | null;
  heading: string | null;
}

export interface Source extends SourceName {
  chunkId: string;
  documentId: string;
}

/** A source used in the answer, with the exact words that support it. */
export interface Citation extends Source {
  snippet: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: (Citation | SourceName)[];
  route: SearchRoute | null;
  searchMs: number | null;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
}

export interface SourcesEvent {
  route: SearchRoute;
  searchMs: number;
  sources: Source[];
}

export interface FinishedTurn {
  /** Null on the public page, where nothing is saved. */
  conversationId: string | null;
  messages: Message[];
}

const workspacePath = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`;

export const fetchConversations = async (workspaceId: string) =>
  (await request<{ conversations: Conversation[] }>(`${workspacePath(workspaceId)}/conversations`))
    .conversations;

export const fetchMessages = async (conversationId: string) =>
  (await request<{ messages: Message[] }>(`/conversations/${conversationId}/messages`)).messages;

export const workspaceChatPath = (workspaceId: string) => `${workspacePath(workspaceId)}/chat`;
export const publicChatPath = (token: string) => `/public/${encodeURIComponent(token)}/chat`;

/** Asks a question. The callbacks run while the answer is being written. */
export async function askQuestion(
  path: string,
  input: { question: string; conversationId?: string },
  callbacks: { onSources: (event: SourcesEvent) => void; onToken: (text: string) => void },
  signal: AbortSignal,
): Promise<FinishedTurn> {
  const res = await send(path, 'POST', input, signal);
  if (!res.ok || !res.body) throw await toApiError(res);
  try {
    for await (const { event, data } of readEvents(res.body)) {
      if (event === 'sources') callbacks.onSources(data as SourcesEvent);
      if (event === 'token') callbacks.onToken((data as { text: string }).text);
      if (event === 'done') return data as FinishedTurn;
      if (event === 'error') throw new ApiError(502, (data as { error: string }).error);
    }
  } catch (err) {
    if (err instanceof ApiError || signal.aborted) throw err;
  }
  throw new ApiError(0, 'The connection was lost before the answer was complete. Try again.');
}

// ---- Dashboard ----

export interface RouteStats {
  route: SearchRoute;
  count: number;
  meanMs: number;
  medianMs: number;
  p90Ms: number;
}

export interface WorkspaceStats {
  total: number;
  routes: RouteStats[];
  llmMedianMs: number | null;
  /** Null until both routes were used. */
  saved: { ms: number; share: number } | null;
  /** The logged-in user's own questions. */
  recent: {
    id: string;
    query: string;
    route: SearchRoute;
    searchMs: number;
    llmMs: number | null;
    createdAt: string;
  }[];
}

export interface MethodResult {
  recallAt5: number;
  mrrAt10: number;
  meanMs: number;
  fastShare: number | null;
}

export interface Evaluation {
  documents: number;
  chunks: number;
  groups: {
    test: {
      questions: number;
      methods: Record<'dense' | 'fast' | 'full' | 'cascade', MethodResult>;
    };
  };
}

export const fetchStats = (workspaceId: string) =>
  request<WorkspaceStats>(`${workspacePath(workspaceId)}/stats`);

export const fetchEvaluation = () => request<Evaluation>('/evaluation');
