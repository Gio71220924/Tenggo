// Sync engine (spec "Sync and conflicts"): pull-then-push with a per-account cursor and a local outbox.
// Storage and transport are passed in, so the web (IndexedDB) and the iPhone (expo-sqlite) share this logic.
import { base64UrlNoPad, fromBase64Url } from './bytes';
import { decryptItem, encryptItem, type ItemKind } from './crypto';
import { mergeAppLists, mergeEntryConflict } from './merge';
import { parseAppList, parseEntry } from './payload';
import type { Sodium } from './sodium';
import type { ItemRecordBody } from './wire';

/** The server's copy of an item: ciphertext only. */
export type StoredItem = ItemRecordBody;

export interface OutboxOp {
  /** Item id; the outbox holds at most one op per item. */
  id: string;
  kind: ItemKind;
  op: 'put' | 'delete';
  /** The server version this change builds on; 0 for an item the server has never seen. */
  baseVersion: number;
  vkVersion: number;
  nonce: string | null;
  ciphertext: string | null;
  /** Not sent before this time (unix ms): the 5-second Undo window of a delete. */
  notBefore: number;
  /** When this op was queued (unix ms); also tells an op apart from a newer one for the same item. */
  queuedAt: number;
  /** A delete keeps the op it replaced, so Undo can put it back. */
  previous?: OutboxOp | null;
}

export interface SyncStore {
  cursor(): Promise<number>;
  setCursor(cursor: number): Promise<void>;
  items(): Promise<StoredItem[]>;
  getItem(id: string): Promise<StoredItem | undefined>;
  saveItems(items: StoredItem[]): Promise<void>;
  /** Oldest first. */
  outbox(): Promise<OutboxOp[]>;
  getOp(id: string): Promise<OutboxOp | undefined>;
  saveOp(op: OutboxOp): Promise<void>;
  removeOp(id: string): Promise<void>;
}

export type PushResult = { ok: true; version: number } | { ok: false; error: 'conflict' | 'vault_rotated'; current: StoredItem | null };

export interface SyncTransport {
  pull(since: number): Promise<{ items: StoredItem[]; cursor: number; more: boolean }>;
  put(id: string, body: { kind: ItemKind; vkVersion: number; nonce: string; ciphertext: string; baseVersion: number }): Promise<PushResult>;
  remove(id: string, baseVersion: number): Promise<PushResult>;
}

/** On a 409: the op to try again on top of `current`, or null to drop the local change. */
export type Resolve = (op: OutboxOp, current: StoredItem | null) => Promise<OutboxOp | null>;

export const UNDO_WINDOW_MS = 5_000;

/** Pulls every change after the stored cursor, tombstones included, and keeps the new cursor. */
export async function pull(store: SyncStore, transport: SyncTransport): Promise<StoredItem[]> {
  const changed: StoredItem[] = [];
  let since = await store.cursor();
  for (;;) {
    const page = await transport.pull(since);
    await store.saveItems(page.items);
    changed.push(...page.items);
    since = page.cursor;
    await store.setCursor(since);
    if (!page.more) return changed;
  }
}

/** Queues a local write. A newer change replaces a pending one but keeps its base version. */
export async function enqueue(store: SyncStore, op: OutboxOp): Promise<void> {
  const pending = await store.getOp(op.id);
  await store.saveOp(pending ? { ...op, baseVersion: pending.baseVersion } : op);
}

/** Queues a delete that waits out the Undo window. */
export async function enqueueDelete(store: SyncStore, item: { id: string; kind: ItemKind; vkVersion: number }, baseVersion: number, now: number) {
  const pending = await store.getOp(item.id);
  await store.saveOp({
    id: item.id,
    kind: item.kind,
    op: 'delete',
    baseVersion: pending?.baseVersion ?? baseVersion,
    vkVersion: item.vkVersion,
    nonce: null,
    ciphertext: null,
    notBefore: now + UNDO_WINDOW_MS,
    queuedAt: now,
    previous: pending ?? null,
  });
}

/** Undo inside the window: the delete never reaches the server. */
export async function undoDelete(store: SyncStore, id: string): Promise<boolean> {
  const op = await store.getOp(id);
  if (op?.op !== 'delete') return false;
  if (op.previous) await store.saveOp(op.previous);
  else await store.removeOp(id);
  return true;
}

/** After the server accepted `op`: drop it, unless a newer change was queued meanwhile; that one moves onto the new version. */
async function settle(store: SyncStore, op: OutboxOp, version: number) {
  const latest = await store.getOp(op.id);
  if (latest?.queuedAt === op.queuedAt) await store.removeOp(op.id);
  else if (latest) await store.saveOp({ ...latest, baseVersion: version });
}

/** Sends due ops in order. Returns whether the server reported a rotated vault key (the app re-encrypts after a pull). */
export async function push(store: SyncStore, transport: SyncTransport, resolve: Resolve, now: number): Promise<{ sent: number; vaultRotated: boolean }> {
  let sent = 0;
  let vaultRotated = false;
  for (const op of await store.outbox()) {
    if (op.notBefore > now) continue;
    if (op.op === 'delete' && op.baseVersion === 0) {
      await store.removeOp(op.id); // never reached the server: nothing to delete there
      continue;
    }
    const result =
      op.op === 'put' && op.nonce !== null && op.ciphertext !== null
        ? await transport.put(op.id, { kind: op.kind, vkVersion: op.vkVersion, nonce: op.nonce, ciphertext: op.ciphertext, baseVersion: op.baseVersion })
        : await transport.remove(op.id, op.baseVersion);
    if (result.ok) {
      sent++;
      const deleted = op.op === 'delete';
      await store.saveItems([
        {
          id: op.id,
          kind: op.kind,
          vkVersion: op.vkVersion,
          nonce: deleted ? null : op.nonce,
          ciphertext: deleted ? null : op.ciphertext,
          version: result.version,
          updatedAt: Math.floor(now / 1000),
          deleted,
        },
      ]);
      await settle(store, op, result.version);
      continue;
    }
    if (result.error === 'vault_rotated') {
      vaultRotated = true;
      continue;
    }
    if (result.current) await store.saveItems([result.current]);
    const next = await resolve(op, result.current);
    if (next) await store.saveOp(next);
    else await store.removeOp(op.id);
  }
  return { sent, vaultRotated };
}

export interface LocalRecord {
  id: string;
  kind: ItemKind;
  vkVersion: number;
  nonce: string;
  ciphertext: string;
  /** Server version the local copy builds on (0 if never synced). */
  baseVersion: number;
  pending: boolean;
}

/** What the screens show: server copies with pending local changes on top. Deleted items drop out. */
export function localView(items: StoredItem[], ops: OutboxOp[]): LocalRecord[] {
  const byId = new Map<string, LocalRecord | null>();
  for (const i of items) {
    byId.set(
      i.id,
      i.deleted || i.nonce === null || i.ciphertext === null
        ? null
        : { id: i.id, kind: i.kind, vkVersion: i.vkVersion, nonce: i.nonce, ciphertext: i.ciphertext, baseVersion: i.version, pending: false },
    );
  }
  for (const op of ops) {
    const base = items.find((i) => i.id === op.id)?.version ?? op.baseVersion;
    byId.set(
      op.id,
      op.op === 'delete' || op.nonce === null || op.ciphertext === null
        ? null
        : { id: op.id, kind: op.kind, vkVersion: op.vkVersion, nonce: op.nonce, ciphertext: op.ciphertext, baseVersion: base, pending: true },
    );
  }
  return [...byId.values()].filter((r): r is LocalRecord => r !== null);
}

/**
 * The standard 409 handler: decrypts both copies, merges them by kind (decisions 5, 8, 9), encrypts the result with
 * a fresh nonce and retries on top of the server's version. A delete on the server wins over a local edit, and a
 * local delete wins over a server edit (decision 45).
 */
export function resolveWithMerge(s: Sodium, vaultKey: Uint8Array): Resolve {
  const open = (r: { id: string; kind: ItemKind; vkVersion: number; nonce: string; ciphertext: string }) =>
    JSON.parse(decryptItem(s, vaultKey, { id: r.id, kind: r.kind, vkVersion: r.vkVersion, schema: 1 }, fromBase64Url(r.nonce), fromBase64Url(r.ciphertext))) as unknown;
  return async (op, current) => {
    if (!current || current.deleted || current.nonce === null || current.ciphertext === null) return null;
    if (op.op === 'delete') return { ...op, baseVersion: current.version };
    if (op.nonce === null || op.ciphertext === null) return null;
    const mine = open({ ...op, nonce: op.nonce, ciphertext: op.ciphertext });
    const theirs = open({ ...current, nonce: current.nonce, ciphertext: current.ciphertext });
    let merged: unknown = mine;
    if (op.kind === 'entry') merged = mergeEntryConflict(s, parseEntry(mine), parseEntry(theirs));
    else if (op.kind === 'app_list') merged = mergeAppLists(s, parseAppList(mine), parseAppList(theirs));
    const meta = { id: op.id, kind: op.kind, vkVersion: op.vkVersion, schema: 1 };
    const sealed = encryptItem(s, vaultKey, meta, JSON.stringify(merged));
    return { ...op, baseVersion: current.version, nonce: base64UrlNoPad(sealed.nonce), ciphertext: base64UrlNoPad(sealed.ciphertext) };
  };
}
