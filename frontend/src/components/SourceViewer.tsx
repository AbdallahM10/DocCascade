import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useId, useRef } from 'react';
import { documentFileUrl, fetchPassage, type Citation } from '../lib/api';
import { sourcePlace } from '../lib/sourcePlace';
import ErrorBoundary from './ErrorBoundary';
import { Button, ErrorMessage, Loading } from './ui';

const PdfPage = lazy(() => import('./PdfPage'));

/** The text of a passage from a Word file, with the cited words highlighted. */
function WordPassage({ citation }: { citation: Citation }) {
  const { documentId, chunkId, snippet } = citation;
  const passage = useQuery({
    queryKey: ['passage', chunkId],
    queryFn: () => fetchPassage(documentId, chunkId),
  });
  if (passage.isPending) return <Loading />;
  if (passage.isError) return <ErrorMessage error={passage.error} />;
  const { text } = passage.data;
  const start = text.indexOf(snippet);
  const end = start + snippet.length;
  return (
    <p className="mx-auto max-w-2xl rounded-md bg-white p-6 text-sm leading-relaxed whitespace-pre-line shadow">
      {start === -1 ? (
        text
      ) : (
        <>
          {text.slice(0, start)}
          <mark className="bg-yellow-200">{snippet}</mark>
          {text.slice(end)}
        </>
      )}
    </p>
  );
}

/** Shows where an answer comes from, so the user can check it. */
export default function SourceViewer({
  citation,
  onClose,
}: {
  citation: Citation;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // showModal keeps the keyboard focus inside, and closes with Escape.
  useEffect(() => dialog.current?.showModal(), []);

  const url = documentFileUrl(citation.documentId);
  const place = sourcePlace(citation);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current.close(); // click outside
      }}
      className="m-auto h-[92dvh] w-[min(60rem,96vw)] rounded-lg bg-slate-100 p-0 shadow-xl backdrop:bg-slate-900/50"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="font-medium break-words">
              {citation.fileName}
              {place && <span className="font-normal text-slate-600">, {place}</span>}
            </h2>
            <p className="mt-1 line-clamp-2 text-sm text-slate-600">“{citation.snippet}”</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={citation.page === null ? url : `${url}#page=${citation.page}`}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-medium text-indigo-700 hover:underline"
            >
              Open file
            </a>
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Close
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {citation.page === null ? (
            <WordPassage citation={citation} />
          ) : (
            <ErrorBoundary>
              <Suspense fallback={<Loading />}>
                <PdfPage url={url} page={citation.page} snippet={citation.snippet} />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
      </div>
    </dialog>
  );
}
