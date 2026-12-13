import { useSyncExternalStore } from 'react';
import { subscribeWorkspace, workspaceState, type StopWorkspaceState } from './stopWorkspace';

export function useWorkspaceState(): StopWorkspaceState {
  return useSyncExternalStore(subscribeWorkspace, workspaceState, workspaceState);
}
