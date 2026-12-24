import { Link, useParams } from 'react-router';
import ChatPanel from '../components/ChatPanel';
import DocumentsPanel from '../components/DocumentsPanel';
import { ErrorMessage, Loading } from '../components/ui';
import { useWorkspace } from '../lib/useWorkspace';

const LINK_STYLE =
  'rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100';

export default function WorkspacePage() {
  const { id = '' } = useParams();
  const { data, isPending, isError, error, refetch } = useWorkspace(id);
  if (isPending) return <Loading />;
  if (isError) return <ErrorMessage error={error} onRetry={() => void refetch()} />;

  const { workspace, members } = data;
  const isVisitor = workspace.role === 'visitor';
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">
          {workspace.name}
        </h1>
        {!isVisitor && (
          <nav className="flex gap-2">
            <Link to={`/workspaces/${workspace.id}/dashboard`} className={LINK_STYLE}>
              Dashboard
            </Link>
            {workspace.role === 'admin' && (
              <Link to={`/workspaces/${workspace.id}/settings`} className={LINK_STYLE}>
                Manage members
              </Link>
            )}
          </nav>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {isVisitor
          ? 'You are a visitor here: you can ask questions.'
          : `${members.length} ${members.length === 1 ? 'person' : 'people'}`}
      </p>
      <div className="mt-8 space-y-10">
        <ChatPanel key={workspace.id} workspaceId={workspace.id} />
        {!isVisitor && (
          <DocumentsPanel workspaceId={workspace.id} isAdmin={workspace.role === 'admin'} />
        )}
      </div>
    </>
  );
}
