import { useMutation } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { documentFileUrl, searchDocuments, type Passage, type SearchResponse } from '../lib/api';
import { Button, ErrorMessage, TextField } from './ui';

function RouteLabel({ route, searchMs }: Pick<SearchResponse, 'route' | 'searchMs'>) {
  const fast = route === 'EARLY_EXIT';
  return (
    <p
      className="text-sm text-slate-500"
      title={
        fast
          ? 'The keyword search was confident, so the full search was skipped.'
          : 'The keyword search was not sure, so the search by meaning also ran.'
      }
    >
      Route: {fast ? 'fast' : 'full'} · {searchMs < 1 ? '<1' : Math.round(searchMs)} ms
    </p>
  );
}

function PassageCard({ passage }: { passage: Passage }) {
  // Browsers open a PDF at a page given as #page=N.
  const anchor = passage.page === null ? '' : `#page=${passage.page}`;
  const place = passage.page === null ? passage.heading : `page ${passage.page}`;
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-4">
      <a
        href={`${documentFileUrl(passage.documentId)}${anchor}`}
        target="_blank"
        rel="noreferrer"
        className="text-sm font-medium text-indigo-700 hover:underline"
      >
        {passage.fileName}
        {place && `, ${place}`}
      </a>
      <p className="mt-2 line-clamp-4 text-sm text-slate-700">{passage.text}</p>
    </li>
  );
}

export default function SearchPanel({ workspaceId }: { workspaceId: string }) {
  const search = useMutation({
    mutationFn: (query: string) => searchDocuments(workspaceId, query),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    search.mutate(String(new FormData(event.currentTarget).get('query')));
  }

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-medium">Search</h2>
      <form onSubmit={handleSubmit} className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <TextField
            label="Question"
            name="query"
            type="search"
            required
            maxLength={1000}
            placeholder="What do I do if a patient is allergic to penicillin?"
          />
        </div>
        <Button type="submit" disabled={search.isPending}>
          {search.isPending ? 'Searching…' : 'Search'}
        </Button>
      </form>
      {search.isError && <ErrorMessage error={search.error} />}
      {search.isSuccess && (
        <div aria-live="polite" className="space-y-3">
          <RouteLabel {...search.data} />
          {search.data.passages.length === 0 ? (
            <p className="text-sm text-slate-600">No matching passages in your documents.</p>
          ) : (
            <ol className="space-y-3">
              {search.data.passages.map((passage) => (
                <PassageCard key={passage.chunkId} passage={passage} />
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
