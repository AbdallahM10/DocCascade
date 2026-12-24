import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage, Loading } from '../components/ui';
import {
  fetchEvaluation,
  fetchStats,
  type Evaluation,
  type SearchRoute,
  type WorkspaceStats,
} from '../lib/api';
import { formatMs, formatPercent } from '../lib/format';
import { useWorkspace } from '../lib/useWorkspace';

const ROUTE_NAMES: Record<SearchRoute, string> = { EARLY_EXIT: 'Fast', ESCALATE: 'Full' };

const METHODS = [
  { key: 'cascade', name: 'DocCascade', detail: 'the router decides' },
  { key: 'full', name: 'Full search always', detail: 'keywords + meaning' },
  { key: 'dense', name: 'Normal RAG', detail: 'meaning only' },
  { key: 'fast', name: 'Keywords only', detail: 'BM25' },
] as const;

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      {note && <dd className="mt-1 text-xs text-slate-500">{note}</dd>}
    </div>
  );
}

function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-slate-600">
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col" className="px-4 py-2 font-medium whitespace-nowrap">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

/** A number with a thin bar, so rows are easy to compare. The bar repeats the number. */
function BarCell({ value, max, label }: { value: number; max: number; label: string }) {
  const width = max > 0 ? (value / max) * 100 : 0;
  return (
    <td className="min-w-32 px-4 py-3 tabular-nums">
      {label}
      <div aria-hidden className="mt-1 h-1.5 rounded-r bg-slate-100">
        <div className="h-full rounded-r bg-indigo-600" style={{ width: `${width}%` }} />
      </div>
    </td>
  );
}

function WorkspaceNumbers({ stats }: { stats: WorkspaceStats }) {
  if (stats.total === 0) {
    return <p className="text-sm text-slate-600">No questions yet. Ask one to see numbers here.</p>;
  }
  const fast = stats.routes.find((route) => route.route === 'EARLY_EXIT')?.count ?? 0;
  const slowest = Math.max(...stats.routes.map((route) => route.p90Ms));
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Questions" value={String(stats.total)} note="asked by the whole team" />
        <Tile
          label="Fast route"
          value={formatPercent(fast / stats.total)}
          note={`${fast} of ${stats.total} questions`}
        />
        <Tile
          label="Search time saved"
          value={stats.saved ? formatPercent(stats.saved.share) : '–'}
          note={
            stats.saved
              ? `about ${formatMs(stats.saved.ms)} in total, estimated`
              : 'needs questions on both routes'
          }
        />
        <Tile
          label="Writing the answer"
          value={stats.llmMedianMs === null ? '–' : formatMs(stats.llmMedianMs)}
          note="median time, with any waiting"
        />
      </dl>
      <Table headers={['Route', 'Questions', 'Median search', '90% are under']}>
        {stats.routes.map((route) => (
          <tr key={route.route}>
            <th scope="row" className="px-4 py-3 font-medium">
              {ROUTE_NAMES[route.route]}
            </th>
            <td className="px-4 py-3 tabular-nums">{route.count}</td>
            <BarCell value={route.medianMs} max={slowest} label={formatMs(route.medianMs)} />
            <BarCell value={route.p90Ms} max={slowest} label={formatMs(route.p90Ms)} />
          </tr>
        ))}
      </Table>
      <h3 className="font-medium">Your recent questions</h3>
      {stats.recent.length === 0 ? (
        <p className="text-sm text-slate-600">You have not asked anything yet.</p>
      ) : (
        <Table headers={['Question', 'Route', 'Search', 'AI', 'Date']}>
          {stats.recent.map((item) => (
            <tr key={item.id}>
              <td dir="auto" className="min-w-48 px-4 py-2 break-words">
                {item.query}
              </td>
              <td className="px-4 py-2">{ROUTE_NAMES[item.route]}</td>
              <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                {formatMs(item.searchMs)}
              </td>
              <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                {item.llmMs === null ? '–' : formatMs(item.llmMs)}
              </td>
              <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                {new Date(item.createdAt).toLocaleString([], {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Comparison({ evaluation }: { evaluation: Evaluation }) {
  const { questions, methods } = evaluation.groups.test;
  const slowest = Math.max(...METHODS.map(({ key }) => methods[key].meanMs));
  return (
    <>
      <p className="text-sm text-slate-600">
        Measured on {questions} test questions about {evaluation.documents} public guides, not on
        your documents. With so few questions, one question changes “answer found” by{' '}
        {Math.round(100 / questions)} points.
      </p>
      <Table headers={['Method', 'Answer found (top 5)', 'Ranking (MRR)', 'Average search']}>
        {METHODS.map(({ key, name, detail }) => {
          const result = methods[key];
          return (
            <tr key={key} className={key === 'cascade' ? 'bg-indigo-50/60' : undefined}>
              <th scope="row" className="px-4 py-3 font-medium">
                {name}
                <span className="block text-xs font-normal text-slate-500">{detail}</span>
              </th>
              <BarCell value={result.recallAt5} max={1} label={formatPercent(result.recallAt5)} />
              <BarCell value={result.mrrAt10} max={1} label={result.mrrAt10.toFixed(2)} />
              <BarCell value={result.meanMs} max={slowest} label={formatMs(result.meanMs)} />
            </tr>
          );
        })}
      </Table>
      <p className="text-xs text-slate-500">
        Answer found: the right passage is among the first five (Recall@5). Ranking: 1.00 means it
        is always first (MRR@10). For search time, shorter is better.
      </p>
    </>
  );
}

export default function DashboardPage() {
  const { id = '' } = useParams();
  const workspace = useWorkspace(id);
  const stats = useQuery({ queryKey: ['stats', id], queryFn: () => fetchStats(id) });
  const evaluation = useQuery({ queryKey: ['evaluation'], queryFn: fetchEvaluation });

  if (workspace.isPending) return <Loading />;
  if (workspace.isError) {
    return <ErrorMessage error={workspace.error} onRetry={() => void workspace.refetch()} />;
  }
  return (
    <>
      <Link to={`/workspaces/${id}`} className="text-sm text-indigo-700 hover:underline">
        ← {workspace.data.workspace.name}
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Dashboard</h1>
      <section className="mt-6 space-y-4">
        <h2 className="text-lg font-medium">Search in this workspace</h2>
        {stats.isPending && <Loading />}
        {stats.isError && <ErrorMessage error={stats.error} onRetry={() => void stats.refetch()} />}
        {stats.data && <WorkspaceNumbers stats={stats.data} />}
      </section>
      <section className="mt-10 space-y-4">
        <h2 className="text-lg font-medium">How the search methods compare</h2>
        {evaluation.isPending && <Loading />}
        {evaluation.isError && (
          <ErrorMessage error={evaluation.error} onRetry={() => void evaluation.refetch()} />
        )}
        {evaluation.data && <Comparison evaluation={evaluation.data} />}
      </section>
    </>
  );
}
