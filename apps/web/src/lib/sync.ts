// Pull, then push the outbox. Offline is not an error: writes stay queued and go out on reconnect.
import { pull, push, resolveWithMerge } from '@tenggo/core';
import { OfflineError, transport } from './api';
import { setMeta, syncStore, type TenggoDb } from './db';
import { accessToken, currentSession } from './session';

export type SyncOutcome = 'synced' | 'offline' | 'locked';

export async function syncNow(db: TenggoDb, now = Date.now()): Promise<SyncOutcome> {
  const x = currentSession();
  if (!x) return 'locked';
  const store = syncStore(db);
  const api = transport(accessToken);
  try {
    await pull(store, api);
    await push(store, api, resolveWithMerge(x.s, x.vaultKey), now);
    await setMeta(db, 'syncedAt', now);
    return 'synced';
  } catch (err) {
    if (err instanceof OfflineError) return 'offline';
    throw err;
  }
}
