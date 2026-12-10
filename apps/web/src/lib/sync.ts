// Pull, then push the outbox. Offline is not an error: writes stay queued and go out on reconnect.
import { decryptItem, fromBase64Url, pull, push, resolveWithMerge, type Resolve, type StoredItem, type SyncStore } from '@tenggo/core';
import { OfflineError, transport } from './api';
import { getMeta, setMeta, syncStore, type TenggoDb } from './db';
import { pickUpVaultKey } from './rotate';
import { accessToken, currentSession, type Session } from './session';

/** Per item: the newest `editedAt` this browser decrypted, and when it first saw the item deleted (unix ms). */
type Seen = Record<string, { editedAt?: number; deletedAt?: number }>;

/**
 * Decision 89 (audit A4): the item AAD binds no version, so a server could serve an older copy, or bring a deleted
 * item back. Returns the copy's `editedAt` if it may be kept, `null` for a tombstone or a newer key's copy, or 'stale'
 * for an older copy, a deleted item served again, or a copy this key should open but can't.
 * ponytail: a newer key's copy (before pick-up) goes in unchecked; it is checked next time it changes. Another
 * device's clock running behind can hold back its edit here until the next edit merges it.
 */
function vet(x: Session, i: StoredItem, prior: Seen[string] = {}): number | null | 'stale' {
  if (i.deleted || i.nonce === null || i.ciphertext === null || i.vkVersion > x.vkVersion) return null;
  let editedAt = NaN;
  try {
    const plain = decryptItem(x.s, x.vaultKey, { id: i.id, kind: i.kind, vkVersion: i.vkVersion, schema: 1 }, fromBase64Url(i.nonce), fromBase64Url(i.ciphertext));
    editedAt = Date.parse((JSON.parse(plain) as { editedAt?: string }).editedAt ?? '');
  } catch {
    // Unreadable under this key: stale below.
  }
  const older = editedAt < (prior.editedAt ?? -Infinity) || (prior.deletedAt !== undefined && editedAt < prior.deletedAt);
  return Number.isNaN(editedAt) || older ? 'stale' : editedAt;
}

/** The sync store with the rollback guard: stale copies stay out of the local store. */
export function guardedStore(db: TenggoDb, x: Session, now = Date.now()) {
  const store = syncStore(db);
  const seen = async () => (await getMeta<Seen>(db, 'seen')) ?? {};
  return {
    ...store,
    isStale: async (i: StoredItem) => vet(x, i, (await seen())[i.id]) === 'stale',
    saveItems: async (items: StoredItem[]) => {
      const all = await seen();
      const kept = items.filter((i) => {
        const prior = all[i.id] ?? {};
        const editedAt = vet(x, i, prior);
        if (editedAt === 'stale') {
          console.warn('Ignored an older or unreadable copy of an item');
          return false;
        }
        if (editedAt !== null) all[i.id] = { ...prior, editedAt };
        else if (i.deleted) all[i.id] = { ...prior, deletedAt: prior.deletedAt ?? now };
        return true;
      });
      await store.saveItems(kept);
      await setMeta(db, 'seen', all);
    },
  } satisfies SyncStore & { isStale: (i: StoredItem) => Promise<boolean> };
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
  // A 409 that carries a stale copy (decision 89) is not merged: the local change goes on top of it.
  const resolve = (): Resolve => {
    const merge = resolveWithMerge(x.s, x.vaultKey);
    return async (op, current) => (current && (await store.isStale(current)) ? { ...op, baseVersion: current.version } : merge(op, current));
  };
  try {
    await pull(store, api);
    // Decision 62: an item under a newer key, or a push refused as `vault_rotated`, means another device rotated.
    const newer = (await store.items()).some((i) => i.vkVersion > x.vkVersion);
    if (newer && (await pickUpVaultKey(db, x))) await pull(store, api);
    const { vaultRotated } = await push(store, api, resolve(), now);
    if (vaultRotated && (await pickUpVaultKey(db, x))) {
      await pull(store, api);
      await push(store, api, resolve(), now);
    }
    await setMeta(db, 'syncedAt', now);
    return 'synced';
  } catch (err) {
    if (err instanceof OfflineError) return 'offline';
    throw err;
  }
}
