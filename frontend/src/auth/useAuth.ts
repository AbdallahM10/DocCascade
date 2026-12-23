import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMe, login, logout, register, type User } from '../lib/api';
import { ME_KEY } from '../lib/queryClient';

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 5 * 60_000 });
}

/** Clears all cached data when the user changes, so nobody sees the previous user's data. */
function useSwitchUser() {
  const queryClient = useQueryClient();
  return (user: User | null) => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY[0] });
    queryClient.setQueryData(ME_KEY, user);
  };
}

export function useLogin() {
  return useMutation({ mutationFn: login, onSuccess: useSwitchUser() });
}

export function useRegister() {
  return useMutation({ mutationFn: register, onSuccess: useSwitchUser() });
}

export function useLogout() {
  const switchUser = useSwitchUser();
  return useMutation({ mutationFn: logout, onSuccess: () => switchUser(null) });
}
