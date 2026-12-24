import type { Citation, SearchRoute, SourceName } from '../lib/api';
import { formatMs } from '../lib/format';
import { sourcePlace } from '../lib/sourcePlace';

export function Question({ text }: { text: string }) {
  return (
    <p
      dir="auto"
      className="ml-auto w-fit max-w-[85%] rounded-lg bg-indigo-600 px-4 py-2 text-sm break-words whitespace-pre-line text-white"
    >
      {text}
    </p>
  );
}

function RouteLabel({ route, searchMs }: { route: SearchRoute; searchMs: number }) {
  const fast = route === 'EARLY_EXIT';
  return (
    <p
      className="text-xs text-slate-500"
      title={
        fast
          ? 'The keyword search was confident, so the full search was skipped.'
          : 'The keyword search was not sure, so the search by meaning also ran.'
      }
    >
      Route: {fast ? 'fast' : 'full'} · {formatMs(searchMs)}
    </p>
  );
}

const describe = (citation: SourceName) =>
  [citation.fileName, sourcePlace(citation)].filter(Boolean).join(', ');

/** False for visitors: the server does not send them what is needed to open a source. */
const canOpen = (citation: Citation | SourceName | undefined): citation is Citation =>
  citation !== undefined && 'documentId' in citation;

/** Must match NOT_FOUND_ANSWER in the backend. It needs no source. */
const NOT_FOUND_ANSWER = "I couldn't find this in your documents.";

interface AnswerProps {
  text: string;
  /** Empty while the answer is being written: they are known at the end. */
  citations: (Citation | SourceName)[];
  route: SearchRoute | null;
  searchMs: number | null;
  /** The answer is still being written. */
  writing?: boolean;
  onOpen: (citation: Citation) => void;
}

/** An answer whose [1] marks are buttons that open the source. */
export function Answer({ text, citations, route, searchMs, writing, onOpen }: AnswerProps) {
  const parts = text.split(/\[(\d+)\]/); // odd positions are citation numbers
  return (
    <div className="max-w-[95%] space-y-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
      <p dir="auto" className="text-sm leading-relaxed break-words whitespace-pre-line">
        {parts.map((part, i) => {
          if (i % 2 === 0) return part;
          const citation = citations.find((c) => c.number === Number(part));
          return (
            <button
              key={i}
              type="button"
              disabled={!canOpen(citation)}
              title={citation && describe(citation)}
              aria-label={citation ? `Source ${part}: ${describe(citation)}` : `Source ${part}`}
              onClick={() => canOpen(citation) && onOpen(citation)}
              className="mx-0.5 rounded bg-indigo-100 px-1.5 text-xs font-medium text-indigo-800 enabled:cursor-pointer enabled:hover:bg-indigo-200"
            >
              {part}
            </button>
          );
        })}
      </p>
      {citations.length > 0 && (
        <ul className="space-y-1">
          {citations.map((citation) => (
            <li key={citation.number}>
              {canOpen(citation) ? (
                <button
                  type="button"
                  onClick={() => onOpen(citation)}
                  className="cursor-pointer text-left text-sm break-words text-indigo-700 hover:underline"
                >
                  {citation.number}. {describe(citation)}
                </button>
              ) : (
                <span className="text-sm break-words text-slate-600">
                  {citation.number}. {describe(citation)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!writing && citations.length === 0 && text !== NOT_FOUND_ANSWER && (
        <p className="text-sm text-amber-800">
          The AI gave no source for this answer. Check it before you rely on it.
        </p>
      )}
      {route && searchMs !== null && <RouteLabel route={route} searchMs={searchMs} />}
    </div>
  );
}
