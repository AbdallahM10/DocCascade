import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ChangeEvent } from 'react';
import {
  approveDocument,
  deleteDocument,
  documentFileUrl,
  fetchDocuments,
  uploadDocument,
  type DocumentInfo,
  type DocumentStatus,
} from '../lib/api';
import { Button, ErrorMessage, Loading } from './ui';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const POLL_MS = 1500;

const documentsKey = (workspaceId: string) => ['documents', workspaceId] as const;

const STATUS_STYLES: Record<DocumentStatus, { label: string; className: string }> = {
  pending: { label: 'Waiting for approval', className: 'bg-sky-100 text-sky-800' },
  processing: { label: 'Processing…', className: 'bg-amber-100 text-amber-800' },
  ready: { label: 'Ready', className: 'bg-emerald-100 text-emerald-800' },
  failed: { label: 'Failed', className: 'bg-red-100 text-red-800' },
};

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function UploadButton({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [current, setCurrent] = useState<{ name: string; percent: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])];
    input.value = ''; // lets the user choose the same file again after an error
    setErrors([]);
    for (const file of files) {
      try {
        if (file.size > MAX_UPLOAD_BYTES) throw new Error('The file is larger than 20 MB');
        setCurrent({ name: file.name, percent: 0 });
        await uploadDocument(workspaceId, file, (percent) =>
          setCurrent({ name: file.name, percent }),
        );
        void queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Upload failed';
        setErrors((previous) => [...previous, `${file.name}: ${reason}`]);
      }
    }
    setCurrent(null);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={inputId}
          type="file"
          multiple
          accept=".pdf,.docx"
          disabled={current !== null}
          onChange={(event) => void handleFiles(event)}
          className="peer sr-only"
        />
        <label
          htmlFor={inputId}
          className="cursor-pointer rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 hover:bg-indigo-700"
        >
          Upload documents
        </label>
        <span className="text-sm text-slate-500">
          PDF or Word (.docx), up to 20 MB each.
          {!isAdmin && ' An admin approves them first.'}
        </span>
      </div>
      {current && (
        <div>
          <p className="truncate text-sm text-slate-600">
            Uploading {current.name} ({current.percent}%)
          </p>
          <progress
            max={100}
            value={current.percent}
            aria-label={`Uploading ${current.name}`}
            className="mt-1 h-2 w-full accent-indigo-600"
          />
        </div>
      )}
      {errors.map((message) => (
        <ErrorMessage key={message} error={new Error(message)} />
      ))}
    </div>
  );
}

function DocumentRow({
  document,
  isAdmin,
  isBusy,
  onApprove,
  onDelete,
}: {
  document: DocumentInfo;
  isAdmin: boolean;
  isBusy: boolean;
  onApprove: () => void;
  onDelete: () => void;
}) {
  const needsDecision = isAdmin && document.status === 'pending';
  const deleteLabel = needsDecision ? 'Reject' : 'Delete';
  const status = STATUS_STYLES[document.status];
  const pages =
    document.pageCount === null
      ? ''
      : ` · ${document.pageCount} ${document.pageCount === 1 ? 'page' : 'pages'}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap">
      <div className="min-w-0">
        <a
          href={documentFileUrl(document.id)}
          target="_blank"
          rel="noreferrer"
          className="block truncate text-sm font-medium hover:underline"
        >
          {document.fileName}
        </a>
        <p className="text-sm text-slate-500">
          {formatSize(document.sizeBytes)}
          {pages}
          {document.uploadedBy && ` · added by ${document.uploadedBy}`}
        </p>
        {document.error && <p className="mt-1 text-sm text-red-700">{document.error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${status.className}`}>
          {status.label}
        </span>
        {needsDecision && (
          <Button
            variant="secondary"
            aria-label={`Approve ${document.fileName}`}
            disabled={isBusy}
            onClick={onApprove}
          >
            Approve
          </Button>
        )}
        {document.canDelete && (
          <Button
            variant="danger"
            aria-label={`${deleteLabel} ${document.fileName}`}
            disabled={isBusy || document.status === 'processing'}
            onClick={onDelete}
          >
            {deleteLabel}
          </Button>
        )}
      </div>
    </li>
  );
}

function DocumentList({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const documents = useQuery({
    queryKey: documentsKey(workspaceId),
    queryFn: () => fetchDocuments(workspaceId),
    // Ask again while something is processing, then stop.
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === 'processing') ? POLL_MS : false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) });
  const remove = useMutation({
    mutationFn: (documentId: string) => deleteDocument(workspaceId, documentId),
    onSettled: refresh,
  });
  const approve = useMutation({
    mutationFn: (documentId: string) => approveDocument(workspaceId, documentId),
    onSettled: refresh,
  });

  if (documents.isPending) return <Loading />;
  if (documents.isError) {
    return <ErrorMessage error={documents.error} onRetry={() => void documents.refetch()} />;
  }
  if (documents.data.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
        No documents yet. Upload a PDF or Word file to get started.
      </p>
    );
  }
  const waiting = documents.data.filter((d) => d.status === 'pending').length;
  return (
    <div className="space-y-3">
      {isAdmin && waiting > 0 && (
        <p className="rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          {waiting === 1 ? '1 document is' : `${waiting} documents are`} waiting for your approval.
          Open a file by its name to read it first.
        </p>
      )}
      {remove.isError && <ErrorMessage error={remove.error} />}
      {approve.isError && <ErrorMessage error={approve.error} />}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {documents.data.map((document) => (
          <DocumentRow
            key={document.id}
            document={document}
            isAdmin={isAdmin}
            isBusy={remove.isPending || approve.isPending}
            onApprove={() => approve.mutate(document.id)}
            onDelete={() => {
              if (window.confirm(`Delete ${document.fileName}? This cannot be undone.`)) {
                remove.mutate(document.id);
              }
            }}
          />
        ))}
      </ul>
    </div>
  );
}

export default function DocumentsPanel({
  workspaceId,
  isAdmin,
}: {
  workspaceId: string;
  isAdmin: boolean;
}) {
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-medium">Documents</h2>
      <UploadButton workspaceId={workspaceId} isAdmin={isAdmin} />
      <DocumentList workspaceId={workspaceId} isAdmin={isAdmin} />
    </section>
  );
}
