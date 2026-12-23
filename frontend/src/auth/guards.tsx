import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorMessage, Loading } from '../components/ui';
import { useMe } from './useAuth';

/** Shows the child routes only to logged-in users. The API enforces the real access rules. */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorMessage error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** Sends users who are already logged in away from the login and register pages. */
export function GuestOnly() {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <Loading />;
  if (me.data) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from ?? '/'} replace />;
  }
  return <Outlet />;
}
