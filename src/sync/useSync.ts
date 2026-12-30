import { useSyncExternalStore } from 'react';
import { sync } from './engine';
import type { SyncStatus } from './engine';

export function useSync(): SyncStatus {
  return useSyncExternalStore(sync.subscribe, sync.getStatus);
}
