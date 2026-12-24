import { Link, Outlet } from 'react-router';
import { useLogout, useMe } from '../auth/useAuth';
import { Button, ErrorMessage } from './ui';

export default function AppLayout() {
  const { data: user } = useMe();
  const logout = useLogout();
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-semibold tracking-tight">
            DocCascade
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-sm text-slate-600">{user?.name}</span>
            <Button
              variant="secondary"
              className="shrink-0"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8">
        {logout.isError && <ErrorMessage error={logout.error} />}
        <Outlet />
      </main>
    </>
  );
}
