import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, ErrorMessage, Loading, RoleBadge, TextField } from '../components/ui';
import { ApiError, createWorkspace, fetchWorkspaces } from '../lib/api';

function CreateWorkspaceForm() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: createWorkspace,
    onSuccess: (workspace) => {
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      void navigate(`/workspaces/${workspace.id}`);
    },
  });
  const nameError = create.error instanceof ApiError ? create.error.fields.name : undefined;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate(String(new FormData(event.currentTarget).get('name')));
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-medium">Create a workspace</h2>
      <div className="mt-3 space-y-3">
        {create.isError && !nameError && <ErrorMessage error={create.error} />}
        <TextField
          label="Workspace name"
          name="name"
          placeholder="City Hospital"
          required
          maxLength={80}
          error={nameError}
        />
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create workspace'}
        </Button>
      </div>
    </form>
  );
}

function WorkspaceList() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['workspaces'],
    queryFn: fetchWorkspaces,
  });
  if (isPending) return <Loading />;
  if (isError) return <ErrorMessage error={error} onRetry={() => void refetch()} />;
  if (data.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
        You have no workspaces yet. Create one, or ask an admin to add you to theirs.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
      {data.map((workspace) => (
        <li key={workspace.id}>
          <Link
            to={`/workspaces/${workspace.id}`}
            className="flex items-center justify-between gap-4 px-4 py-4 hover:bg-slate-50"
          >
            <span className="min-w-0 truncate font-medium">{workspace.name}</span>
            <RoleBadge label={workspace.role} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function WorkspacesPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Your workspaces</h1>
      <div className="mt-6 grid items-start gap-6 md:grid-cols-[2fr_1fr]">
        <WorkspaceList />
        <CreateWorkspaceForm />
      </div>
    </>
  );
}
