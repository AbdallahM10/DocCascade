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

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;

  // A proxy error page is not JSON, so a failed parse must not hide the real problem.
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const problem = data as { error?: string; fields?: Record<string, string> } | null;
    throw new ApiError(
      res.status,
      problem?.error ?? 'Something went wrong. Please try again.',
      problem?.fields,
    );
  }
  return data as T;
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

export type Role = 'admin' | 'member';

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
  members: Member[];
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

// ---- Documents ----

export type DocumentStatus = 'processing' | 'ready' | 'failed';

export interface DocumentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  error: string | null;
  createdAt: string;
}

const documentsPath = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents`;

export const fetchDocuments = async (workspaceId: string) =>
  (await request<{ documents: DocumentInfo[] }>(documentsPath(workspaceId))).documents;

export const deleteDocument = (workspaceId: string, documentId: string) =>
  request<void>(`${documentsPath(workspaceId)}/${documentId}`, 'DELETE');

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

// ---- Search ----

export interface Passage {
  chunkId: string;
  documentId: string;
  fileName: string;
  page: number | null;
  heading: string | null;
  text: string;
}

export interface SearchResponse {
  /** EARLY_EXIT: the fast search was enough. ESCALATE: the full search ran. */
  route: 'EARLY_EXIT' | 'ESCALATE';
  searchMs: number;
  passages: Passage[];
}

export const searchDocuments = (workspaceId: string, query: string) =>
  request<SearchResponse>(`/workspaces/${encodeURIComponent(workspaceId)}/search`, 'POST', {
    query,
  });
