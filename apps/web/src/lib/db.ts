// IndexedDB through Dexie. Only ciphertext, wraps, seals and salts are stored: no entry text, key or passphrase.
import Dexie, { type EntityTable } from 'dexie';
import type { KdfParamsSchema, OutboxOp, StoredItem, SyncStore } from '@tenggo/core';
import type { z } from 'zod';

/** This browser's device, set up in Setup. Binary values are base64url. */
export interface DeviceRecord {
  /** Known on the setup browser only; a browser added by approval never learns it, and nothing reads it. */
  accountId: string | null;
  deviceId: string;
  email: string;
  kdfSalt: string;
  kdfParams: z.infer<typeof KdfParamsSchema>;
  /** Device seed wrapped under `kek` (crypto-spec §4). Always present: the passphrase fallback. */
  seedWrap: string;
  /** Second wrap under the passkey PRF key (decision 38), with the passkey's credential id. */
  prfSeedWrap: string | null;
  credentialId: string | null;
  /** The vault key sealed to this device, so unlock works offline. */
  vkSeal: string;
  vkVersion: number;
  /** The recovery key copy kept by the setup browser (decision 39). */
  recoveryKeyWrap: string | null;
  /** When that copy was made (unix ms), for "Saved {date}" in Settings (decision 79). Absent on older records. */
  recoveryKeySavedAt?: number | null;
}

interface Meta {
  key: string;
  value: unknown;
}

export class TenggoDb extends Dexie {
  meta!: EntityTable<Meta, 'key'>;
  items!: EntityTable<StoredItem, 'id'>;
  outbox!: EntityTable<OutboxOp, 'id'>;

  constructor(name = 'tenggo') {
    super(name);
    this.version(1).stores({ meta: 'key', items: 'id', outbox: 'id, queuedAt' });
  }
}

export const getMeta = async <T>(db: TenggoDb, key: string): Promise<T | undefined> => (await db.meta.get(key))?.value as T | undefined;
export const setMeta = async (db: TenggoDb, key: string, value: unknown) => void (await db.meta.put({ key, value }));

/** Empties every store: the device, its keys' wraps, items, outbox and settings (decision 63, recovery to another account). */
export const wipeLocal = (db: TenggoDb) => db.transaction('rw', db.meta, db.items, db.outbox, () => Promise.all([db.meta.clear(), db.items.clear(), db.outbox.clear()]));

export const getDevice = (db: TenggoDb) => getMeta<DeviceRecord>(db, 'device');
export const setDevice = (db: TenggoDb, device: DeviceRecord) => setMeta(db, 'device', device);

/** The sync engine's view of this database. */
export function syncStore(db: TenggoDb): SyncStore {
  return {
    cursor: async () => (await getMeta<number>(db, 'cursor')) ?? 0,
    setCursor: (cursor) => setMeta(db, 'cursor', cursor),
    items: () => db.items.toArray(),
    getItem: (id) => db.items.get(id),
    saveItems: async (items) => void (await db.items.bulkPut(items)),
    outbox: () => db.outbox.orderBy('queuedAt').toArray(),
    getOp: (id) => db.outbox.get(id),
    saveOp: async (op) => void (await db.outbox.put(op)),
    removeOp: (id) => db.outbox.delete(id),
  };
}
