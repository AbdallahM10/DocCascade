import { Link, useParams } from 'react-router';
import { ErrorMessage, Loading } from '../components/ui';
import { useWorkspace } from '../lib/useWorkspace';

export default function WorkspacePage() {
  const { id = '' } = useParams();
  const { data, isPending, isError, error, refetch } = useWorkspace(id);
  if (isPending) return <Loading />;
  if (isError) return <ErrorMessage error={error} onRetry={() => void refetch()} />;

  const { workspace, members } = data;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">
          {workspace.name}
        </h1>
        {workspace.role === 'admin' && (
          <Link
            to={`/workspaces/${workspace.id}/settings`}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Manage members
          </Link>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {members.length} {members.length === 1 ? 'member' : 'members'}
      </p>
      <p className="mt-6 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
        No documents yet. Uploading is coming in the next version.
      </p>
    </>
  );
}
