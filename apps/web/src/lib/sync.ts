// Pull, then push the outbox. Offline is not an error: writes stay queued and go out on reconnect.
import { pull, push, resolveWithMerge } from '@tenggo/core';
import { OfflineError, transport } from './api';
import { setMeta, syncStore, type TenggoDb } from './db';
import { pickUpVaultKey } from './rotate';
import { accessToken, currentSession } from './session';

export type SyncOutcome = 'synced' | 'offline' | 'locked';

export async function syncNow(db: TenggoDb, now = Date.now()): Promise<SyncOutcome> {
  const x = currentSession();
  if (!x) return 'locked';
  const store = syncStore(db);
  const api = transport(accessToken);
  try {
    await pull(store, api);
    // Decision 62: an item under a newer key, or a push refused as `vault_rotated`, means another device rotated.
    const newer = (await store.items()).some((i) => i.vkVersion > x.vkVersion);
    if (newer && (await pickUpVaultKey(db, x))) await pull(store, api);
    const { vaultRotated } = await push(store, api, resolveWithMerge(x.s, x.vaultKey), now);
    if (vaultRotated && (await pickUpVaultKey(db, x))) {
      await pull(store, api);
      await push(store, api, resolveWithMerge(x.s, x.vaultKey), now);
    }
    await setMeta(db, 'syncedAt', now);
    return 'synced';
  } catch (err) {
    if (err instanceof OfflineError) return 'offline';
    throw err;
  }
}
