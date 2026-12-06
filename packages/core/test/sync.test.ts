// Sync engine and outbox (spec "Sync and conflicts", decision 45), against an in-memory store and a fake server
// that applies the API's baseVersion and 409 rules.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  base64UrlNoPad,
  decryptItem,
  encryptItem,
  enqueue,
  enqueueDelete,
  fromBase64Url,
  generateVaultKey,
  loadSodium,
  localView,
  pull,
  push,
  resolveWithMerge,
  undoDelete,
  type Entry,
  type OutboxOp,
  type PushResult,
  type Sodium,
  type StoredItem,
  type SyncStore,
  type SyncTransport,
} from '../src/index';

let s: Sodium;
let key: Uint8Array;
beforeAll(async () => {
  s = await loadSodium();
  key = generateVaultKey(s);
});

function memoryStore(): SyncStore & { ops: Map<string, OutboxOp>; saved: Map<string, StoredItem> } {
  let cursor = 0;
  const saved = new Map<string, StoredItem>();
  const ops = new Map<string, OutboxOp>();
  return {
    saved,
    ops,
    cursor: async () => cursor,
    setCursor: async (c) => void (cursor = c),
    items: async () => [...saved.values()],
    getItem: async (id) => saved.get(id),
    saveItems: async (items) => items.forEach((i) => saved.set(i.id, i)),
    outbox: async () => [...ops.values()].sort((a, b) => a.queuedAt - b.queuedAt),
    getOp: async (id) => ops.get(id),
    saveOp: async (op) => void ops.set(op.id, op),
    removeOp: async (id) => void ops.delete(id),
  };
}

function fakeServer(pageSize = 2) {
  const items = new Map<string, StoredItem>();
  let counter = 0;
  let vk = 1;
  const transport: SyncTransport & { onPut?: (() => Promise<void>) | undefined } = {
    pull: async (since) => {
      const all = [...items.values()].filter((i) => i.version > since).sort((a, b) => a.version - b.version);
      const page = all.slice(0, pageSize);
      return { items: page, cursor: page.length ? (page.at(-1)?.version ?? since) : Math.max(since, counter), more: all.length > pageSize };
    },
    put: async (id, body): Promise<PushResult> => {
      await transport.onPut?.();
      const current = items.get(id) ?? null;
      if (body.vkVersion !== vk) return { ok: false, error: 'vault_rotated', current };
      if ((current?.version ?? 0) !== body.baseVersion) return { ok: false, error: 'conflict', current };
      items.set(id, { id, kind: body.kind, vkVersion: body.vkVersion, nonce: body.nonce, ciphertext: body.ciphertext, version: ++counter, updatedAt: 0, deleted: false });
      return { ok: true, version: counter };
    },
    remove: async (id, baseVersion): Promise<PushResult> => {
      const current = items.get(id) ?? null;
      if (!current || current.deleted || current.version !== baseVersion) return { ok: false, error: 'conflict', current };
      items.set(id, { ...current, nonce: null, ciphertext: null, deleted: true, version: ++counter });
      return { ok: true, version: counter };
    },
  };
  return { transport, items, rotate: () => void (vk += 1) };
}

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (did: string, editedAt = '2026-12-07T10:00:00+07:00'): Entry => ({
  schema: 1,
  date: '2026-12-07',
  loggedAt: '2026-12-07T09:00:00+07:00',
  editedAt,
  did,
  software: [],
  softwareNote: null,
  instructions: [],
});

function putOp(id: string, payload: unknown, baseVersion = 0, queuedAt = 1): OutboxOp {
  const sealed = encryptItem(s, key, { id, kind: 'entry', vkVersion: 1, schema: 1 }, JSON.stringify(payload));
  return { id, kind: 'entry', op: 'put', baseVersion, vkVersion: 1, nonce: base64UrlNoPad(sealed.nonce), ciphertext: base64UrlNoPad(sealed.ciphertext), notBefore: 0, queuedAt };
}

const open = (r: { id: string; nonce: string | null; ciphertext: string | null }) =>
  JSON.parse(decryptItem(s, key, { id: r.id, kind: 'entry', vkVersion: 1, schema: 1 }, fromBase64Url(r.nonce ?? ''), fromBase64Url(r.ciphertext ?? ''))) as Entry;

const noResolve = async () => null;

describe('sync', () => {
  it('pushes creates and updates, then pulls every page with the cursor', async () => {
    const server = fakeServer();
    const a = memoryStore();
    for (const n of [1, 2, 3]) await enqueue(a, putOp(ID(n), entry(`day ${n}`), 0, n));
    expect(await push(a, server.transport, noResolve, 0)).toEqual({ sent: 3, vaultRotated: false });
    expect(a.ops.size).toBe(0);
    expect(a.saved.get(ID(3))?.version).toBe(3);

    const b = memoryStore();
    expect((await pull(b, server.transport)).map((i) => i.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(await b.cursor()).toBe(3);
    expect(await pull(b, server.transport)).toEqual([]);
  });

  it('keeps the first base version when a pending change is replaced', async () => {
    const store = memoryStore();
    await enqueue(store, putOp(ID(1), entry('first'), 4, 1));
    await enqueue(store, putOp(ID(1), entry('second'), 9, 2));
    const op = await store.getOp(ID(1));
    expect(op?.baseVersion).toBe(4);
    expect(open({ id: ID(1), nonce: op?.nonce ?? null, ciphertext: op?.ciphertext ?? null }).did).toBe('second');
  });

  it('moves a change typed while the request was in flight onto the new version', async () => {
    const server = fakeServer();
    const store = memoryStore();
    await enqueue(store, putOp(ID(1), entry('first'), 0, 1));
    server.transport.onPut = async () => {
      server.transport.onPut = undefined;
      await enqueue(store, putOp(ID(1), entry('typed meanwhile'), 0, 2));
    };
    await push(store, server.transport, noResolve, 0);
    expect((await store.getOp(ID(1)))?.baseVersion).toBe(1);
    await push(store, server.transport, noResolve, 0);
    expect(open(server.items.get(ID(1)) as StoredItem).did).toBe('typed meanwhile');
  });

  it('merges a conflict and retries on top of the server copy', async () => {
    const server = fakeServer();
    const here = memoryStore();
    const there = memoryStore();
    await enqueue(here, putOp(ID(1), entry('original'), 0, 1));
    await push(here, server.transport, noResolve, 0);
    await pull(there, server.transport);
    await enqueue(there, putOp(ID(1), { ...entry('edited there', '2026-12-07T11:00:00+07:00'), instructions: [{ id: ID(50), from: null, text: 'B', done: false }] }, 1, 2));
    await push(there, server.transport, noResolve, 0);
    await enqueue(here, putOp(ID(1), { ...entry('edited here', '2026-12-07T10:30:00+07:00'), instructions: [{ id: ID(51), from: null, text: 'A', done: true }] }, 1, 3));
    await push(here, server.transport, resolveWithMerge(s, key), 0);
    expect((await here.getOp(ID(1)))?.baseVersion).toBe(2);
    await push(here, server.transport, resolveWithMerge(s, key), 0);
    const final = open(server.items.get(ID(1)) as StoredItem);
    expect(final.did).toBe('edited there');
    expect(final.instructions.map((i) => i.text).sort()).toEqual(['A', 'B']);
  });

  it('lets a delete on the server win over a local edit (decision 45)', async () => {
    const server = fakeServer();
    const here = memoryStore();
    const there = memoryStore();
    await enqueue(here, putOp(ID(1), entry('x'), 0, 1));
    await push(here, server.transport, noResolve, 0);
    await pull(there, server.transport);
    await enqueueDelete(there, { id: ID(1), kind: 'entry', vkVersion: 1 }, 1, 0);
    await push(there, server.transport, noResolve, 10_000);
    await enqueue(here, putOp(ID(1), entry('edit'), 1, 2));
    await push(here, server.transport, resolveWithMerge(s, key), 0);
    expect(here.ops.size).toBe(0);
    expect(here.saved.get(ID(1))?.deleted).toBe(true);
  });

  it('holds a delete for the Undo window, and Undo brings the previous change back', async () => {
    const server = fakeServer();
    const store = memoryStore();
    await enqueue(store, putOp(ID(1), entry('kept'), 0, 1));
    await push(store, server.transport, noResolve, 0);
    await enqueue(store, putOp(ID(1), entry('pending edit'), 1, 2));
    await enqueueDelete(store, { id: ID(1), kind: 'entry', vkVersion: 1 }, 1, 1_000);
    expect(await push(store, server.transport, noResolve, 5_999)).toMatchObject({ sent: 0 });
    expect(await undoDelete(store, ID(1))).toBe(true);
    expect((await store.getOp(ID(1)))?.op).toBe('put');
    expect(await undoDelete(store, ID(1))).toBe(false);
    await enqueueDelete(store, { id: ID(1), kind: 'entry', vkVersion: 1 }, 1, 1_000);
    expect(await push(store, server.transport, noResolve, 6_000)).toMatchObject({ sent: 1 });
    expect(server.items.get(ID(1))?.deleted).toBe(true);
  });

  it('drops a delete of an item the server never saw, and Undo of a fresh item removes the op', async () => {
    const server = fakeServer();
    const store = memoryStore();
    await enqueue(store, putOp(ID(1), entry('never sent'), 0, 1));
    await enqueueDelete(store, { id: ID(1), kind: 'entry', vkVersion: 1 }, 0, 0);
    expect(await push(store, server.transport, noResolve, 10_000)).toEqual({ sent: 0, vaultRotated: false });
    expect(store.ops.size).toBe(0);
    expect(server.items.size).toBe(0);
    await enqueueDelete(store, { id: ID(2), kind: 'entry', vkVersion: 1 }, 0, 0);
    expect(await undoDelete(store, ID(2))).toBe(true);
    expect(store.ops.size).toBe(0);
  });

  it('reports a rotated vault key and keeps the op', async () => {
    const server = fakeServer();
    const store = memoryStore();
    server.rotate();
    await enqueue(store, putOp(ID(1), entry('x'), 0, 1));
    expect(await push(store, server.transport, noResolve, 0)).toEqual({ sent: 0, vaultRotated: true });
    expect(store.ops.size).toBe(1);
  });

  it('shows server copies with pending changes on top, without deleted items', () => {
    const a = putOp(ID(1), entry('server'), 0, 1);
    const items: StoredItem[] = [
      { id: ID(1), kind: 'entry', vkVersion: 1, nonce: a.nonce, ciphertext: a.ciphertext, version: 3, updatedAt: 0, deleted: false },
      { id: ID(2), kind: 'entry', vkVersion: 1, nonce: a.nonce, ciphertext: a.ciphertext, version: 4, updatedAt: 0, deleted: false },
      { id: ID(3), kind: 'entry', vkVersion: 1, nonce: null, ciphertext: null, version: 5, updatedAt: 0, deleted: true },
    ];
    const ops: OutboxOp[] = [
      putOp(ID(1), entry('local'), 3, 2),
      { ...putOp(ID(2), entry('x'), 4, 3), op: 'delete', nonce: null, ciphertext: null },
      putOp(ID(4), entry('new'), 0, 4),
    ];
    const view = localView(items, ops);
    expect(view.map((r) => [r.id, r.pending, r.baseVersion])).toEqual([
      [ID(1), true, 3],
      [ID(4), true, 0],
    ]);
    expect(open(view[0] as { id: string; nonce: string; ciphertext: string }).did).toBe('local');
  });
});
