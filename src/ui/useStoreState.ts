import { useSyncExternalStore } from 'react';
import type { LedgerStore, LedgerStoreState } from '../application/ledgerStore';

export function useLedgerState(store: LedgerStore): LedgerStoreState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
