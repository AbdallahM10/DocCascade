import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import PublicLinkCard from '../components/PublicLinkCard';
import { Button, ErrorMessage, Loading, RoleBadge, TextField } from '../components/ui';
import { addMember, ApiError, removeMember, type Member, type Role } from '../lib/api';
import { useWorkspace, workspaceKey } from '../lib/useWorkspace';

function AddMemberForm({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const roleId = useId();
  const add = useMutation({
    mutationFn: (input: { email: string; role: Role }) => addMember(workspaceId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workspaceKey(workspaceId) }),
  });
  const emailError = add.error instanceof ApiError ? add.error.fields.email : undefined;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    add.mutate(
      { email: String(data.get('email')), role: String(data.get('role')) as Role },
      { onSuccess: () => form.reset() },
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
    >
      <h2 className="font-medium">Add a member</h2>
      {add.isError && !emailError && <ErrorMessage error={add.error} />}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="off"
        required
        hint="They need a DocCascade account first."
        error={emailError}
      />
      <div>
        <label htmlFor={roleId} className="block text-sm font-medium text-slate-700">
          Role
        </label>
        <select
          id={roleId}
          name="role"
          defaultValue="member"
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm"
        >
          <option value="member">Member</option>
          <option value="visitor">Visitor</option>
          <option value="admin">Admin</option>
        </select>
        <ul className="mt-2 space-y-1 text-sm text-slate-500">
          <li>Member: asks, reads and uploads. An admin approves the uploads.</li>
          <li>Visitor: only asks. Answers can come from any document in this workspace.</li>
          <li>Admin: also approves and deletes documents, and manages people.</li>
        </ul>
      </div>
      <Button type="submit" disabled={add.isPending}>
        {add.isPending ? 'Adding…' : 'Add member'}
      </Button>
    </form>
  );
}

function MemberList({ workspaceId, members }: { workspaceId: string; members: Member[] }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (userId: string) => removeMember(workspaceId, userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workspaceKey(workspaceId) }),
  });

  function handleRemove(member: Member) {
    if (window.confirm(`Remove ${member.name} from this workspace?`)) remove.mutate(member.id);
  }

  return (
    <div className="space-y-3">
      {remove.isError && <ErrorMessage error={remove.error} />}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {members.map((member) => (
          <li key={member.id} className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{member.name}</p>
              <p className="truncate text-sm text-slate-600">{member.email}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <RoleBadge label={member.isOwner ? 'owner' : member.role} />
              {!member.isOwner && (
                <Button
                  variant="danger"
                  aria-label={`Remove ${member.name}`}
                  disabled={remove.isPending}
                  onClick={() => handleRemove(member)}
                >
                  Remove
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function WorkspaceSettingsPage() {
  const { id = '' } = useParams();
  const { data, isPending, isError, error, refetch } = useWorkspace(id);
  if (isPending) return <Loading />;
  if (isError) return <ErrorMessage error={error} onRetry={() => void refetch()} />;

  return (
    <>
      <Link to={`/workspaces/${id}`} className="text-sm text-indigo-700 hover:underline">
        ← {data.workspace.name}
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Members and access</h1>
      {data.workspace.role === 'admin' ? (
        <div className="mt-6 grid items-start gap-6 md:grid-cols-[2fr_1fr]">
          <MemberList workspaceId={id} members={data.members} />
          <div className="space-y-6">
            <AddMemberForm workspaceId={id} />
            <PublicLinkCard workspaceId={id} token={data.publicToken ?? null} />
          </div>
        </div>
      ) : (
        <p className="mt-6 text-sm text-slate-600">Only workspace admins can manage members.</p>
      )}
    </>
  );
}
