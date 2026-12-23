import { useQuery } from '@tanstack/react-query';
import { fetchWorkspace } from './api';

export const workspaceKey = (id: string) => ['workspace', id] as const;

export function useWorkspace(id: string) {
  return useQuery({ queryKey: workspaceKey(id), queryFn: () => fetchWorkspace(id) });
}
