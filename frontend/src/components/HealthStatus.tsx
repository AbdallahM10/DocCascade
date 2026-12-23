import { useQuery } from '@tanstack/react-query';
import { fetchHealth, type ServiceStatus } from '../lib/api';

const LABELS = { api: 'API', mongo: 'Database', search: 'Search service' } as const;

function Badge({ status }: { status: ServiceStatus }) {
  const ok = status === 'ok';
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
        ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
      }`}
    >
      {ok ? 'OK' : 'Down'}
    </span>
  );
}

export default function HealthStatus() {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 10_000,
  });

  if (isPending) return <p className="text-sm text-slate-500">Checking services…</p>;
  if (isError) {
    return (
      <p role="alert" className="text-sm text-red-700">
        Could not reach the API: {error.message}
      </p>
    );
  }

  return (
    <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
      {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((key) => (
        <li key={key} className="flex items-center justify-between px-4 py-3">
          <span className="text-sm">{LABELS[key]}</span>
          <Badge status={data.services[key]} />
        </li>
      ))}
    </ul>
  );
}
