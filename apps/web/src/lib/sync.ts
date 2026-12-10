// Pull, then push the outbox. Offline is not an error: writes stay queued and go out on reconnect.
import { decryptItem, fromBase64Url, pull, push, resolveWithMerge, type StoredItem, type SyncStore } from '@tenggo/core';
import { OfflineError, transport } from './api';
import { getMeta, setMeta, syncStore, type TenggoDb } from './db';
import { pickUpVaultKey } from './rotate';
import { accessToken, currentSession, type Session } from './session';

/** Per item: the newest `editedAt` this browser decrypted, and when it first saw the item deleted (unix ms). */
type Seen = Record<string, { editedAt?: number; deletedAt?: number }>;

const editedAtOf = (x: Session, i: StoredItem): number => {
  try {
    const plain = decryptItem(x.s, x.vaultKey, { id: i.id, kind: i.kind, vkVersion: i.vkVersion, schema: 1 }, fromBase64Url(i.nonce ?? ''), fromBase64Url(i.ciphertext ?? ''));
    return Date.parse((JSON.parse(plain) as { editedAt?: string }).editedAt ?? '');
  } catch {
    return NaN;
  }
};

/**
 * Decision 89 (audit A4): the item AAD binds no version, so a server could serve an older copy, or bring a deleted
 * item back. Such a copy is kept out of the local store.
 * ponytail: a copy this key can't open (a newer key version, before pick-up) goes in unchecked; it is checked next time
 * it changes. Another device's clock running behind can hold back its edit here until the next edit merges it.
 */
export function guardedStore(db: TenggoDb, x: Session, now = Date.now()): SyncStore {
  const store = syncStore(db);
  return {
    ...store,
    saveItems: async (items) => {
      const seen = (await getMeta<Seen>(db, 'seen')) ?? {};
      const kept = items.filter((i) => {
        const prior = seen[i.id] ?? {};
        if (i.deleted || i.nonce === null || i.ciphertext === null) {
          seen[i.id] = { ...prior, deletedAt: prior.deletedAt ?? now };
          return true;
        }
        const editedAt = editedAtOf(x, i);
        if (Number.isNaN(editedAt)) return true;
        if (editedAt < (prior.editedAt ?? -Infinity) || (prior.deletedAt !== undefined && editedAt < prior.deletedAt)) {
          console.warn('Ignored an older copy of an item');
          return false;
        }
        seen[i.id] = { ...prior, editedAt };
        return true;
      });
      await store.saveItems(kept);
      await setMeta(db, 'seen', seen);
    },
  };
}

export type SyncOutcome = 'synced' | 'offline' | 'locked';

export async function syncNow(db: TenggoDb, now = Date.now()): Promise<SyncOutcome> {
  const x = currentSession();
  if (!x) return 'locked';
  const store = guardedStore(db, x, now);
  // Decision 90: once locked or wiped, a sync stops at its next network step instead of using keys being zeroed.
  const alive = () => {
    if (currentSession() !== x) throw new Error('Locked');
  };
  const live =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A) => {
      alive();
      const r = await f(...a);
      alive();
      return r;
    };
  const raw = transport(accessToken);
  const api = { pull: live(raw.pull), put: live(raw.put), remove: live(raw.remove) };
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
