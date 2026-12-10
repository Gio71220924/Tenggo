// Local store, session and diary (milestone 3: ciphertext only in IndexedDB; locking clears keys).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DecryptionError,
  base64UrlNoPad,
  deriveDeviceKeys,
  encryptItem,
  derivePassphraseKeys,
  generateDeviceSeed,
  generateVaultKey,
  loadSodium,
  rotationProof,
  sealVaultKey,
  wrapDeviceSeed,
  type Entry,
} from '@tenggo/core';
import V from '../../../../docs/crypto/test-vectors.json';
import { transport } from './api';
import { TenggoDb, getDevice, setDevice, type DeviceRecord } from './db';
import { deleteEntry, loadDiary, saveEntry, undoDeleteEntry } from './diary';
import { currentSession, lock, unlockWithPassphrase } from './session';
import { pickUpVaultKey } from './rotate';
import { syncNow } from './sync';

const PASSPHRASE = 'correct horse battery staple';
const SAMPLE = JSON.parse(V.itemEncryption.plaintext) as Entry;
const kdfParams = { opslimit: 3, memlimit: 64 * 1024 * 1024 };

async function device(): Promise<{ record: DeviceRecord; vaultKey: Uint8Array }> {
  const s = await loadSodium();
  const salt = s.randombytes_buf(16);
  const { kek } = derivePassphraseKeys(s, PASSPHRASE, salt, kdfParams);
  const seed = generateDeviceSeed(s);
  const vaultKey = generateVaultKey(s);
  const deviceId = crypto.randomUUID();
  const record: DeviceRecord = {
    accountId: crypto.randomUUID(),
    deviceId,
    email: 'gio@example.com',
    kdfSalt: base64UrlNoPad(salt),
    kdfParams,
    seedWrap: base64UrlNoPad(wrapDeviceSeed(s, kek, seed, deviceId)),
    prfSeedWrap: null,
    credentialId: null,
    vkSeal: base64UrlNoPad(sealVaultKey(s, vaultKey, deriveDeviceKeys(s, seed).box.publicKey)),
    vkVersion: 1,
    recoveryKeyWrap: null,
  };
  return { record, vaultKey };
}

const freshDb = () => new TenggoDb(`test-${crypto.randomUUID()}`);

afterEach(() => {
  lock();
  vi.unstubAllGlobals();
});

describe('session', () => {
  it('unlocks with the passphrase locally and lock() wipes every key', async () => {
    const { record, vaultKey } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    expect(Buffer.from(x.vaultKey).equals(Buffer.from(vaultKey))).toBe(true);
    const held = [x.vaultKey, x.seed, x.keys.box.privateKey, x.keys.sign.privateKey];
    lock();
    expect(currentSession()).toBeNull();
    for (const k of held) expect(k.every((b) => b === 0)).toBe(true);
  });

  it('rejects a wrong passphrase without opening a session', async () => {
    const { record } = await device();
    await expect(unlockWithPassphrase(record, 'wrong horse battery staple')).rejects.toBeInstanceOf(DecryptionError);
    expect(currentSession()).toBeNull();
  });
});

describe('diary', () => {
  it('stores entries only as ciphertext and reads them back', async () => {
    const db = freshDb();
    const { record } = await device();
    await setDevice(db, record);
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    const id = await saveEntry(db, x, null, SAMPLE);
    const diary = await loadDiary(db, x);
    expect(diary.entries).toEqual([{ id, entry: SAMPLE, baseVersion: 0, pending: true }]);
    const dump = JSON.stringify([await db.meta.toArray(), await db.items.toArray(), await db.outbox.toArray()]);
    expect(dump).not.toContain(SAMPLE.did);
    expect(dump).not.toContain('Jupyter');
    expect(dump).not.toContain(PASSPHRASE);
    expect((await getDevice(db))?.deviceId).toBe(record.deviceId);
  });

  it('does not create an entry while all three answers are empty (decision 7)', async () => {
    const db = freshDb();
    const { record } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    expect(await saveEntry(db, x, null, { ...SAMPLE, did: ' ', software: [], instructions: [] })).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });

  it('hides a deleted entry at once, and Undo brings it back', async () => {
    const db = freshDb();
    const { record } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    await saveEntry(db, x, null, SAMPLE);
    const [entry] = (await loadDiary(db, x)).entries;
    if (!entry) throw new Error('no entry');
    await deleteEntry(db, x, entry);
    expect((await loadDiary(db, x)).entries).toEqual([]);
    expect(await undoDeleteEntry(db, entry.id)).toBe(true);
    expect((await loadDiary(db, x)).entries.map((e) => e.id)).toEqual([entry.id]);
  });
});

describe('api and sync', () => {
  it('turns a 409 into a conflict with the stored item', async () => {
    const current = { id: crypto.randomUUID(), kind: 'entry', vkVersion: 1, nonce: null, ciphertext: null, version: 4, updatedAt: 0, deleted: true };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'conflict', current }), { status: 409 })));
    const result = await transport(async () => 'token').put(current.id, { kind: 'entry', vkVersion: 1, nonce: 'AA', ciphertext: 'AA', baseVersion: 1 });
    expect(result).toEqual({ ok: false, error: 'conflict', current });
  });

  it('reports offline when the API cannot be reached, and keeps the outbox', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const db = freshDb();
    const { record } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    await saveEntry(db, x, null, SAMPLE);
    expect(await syncNow(db)).toBe('offline');
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('rollback guard (decision 89)', () => {
  async function setUp() {
    const db = freshDb();
    const { record } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    x.token = { value: 'token', expiresAt: Date.now() / 1000 + 3600 };
    const copy = (id: string, editedAt: string, version: number) => {
      const sealed = encryptItem(x.s, x.vaultKey, { id, kind: 'entry', vkVersion: 1, schema: 1 }, JSON.stringify({ ...SAMPLE, editedAt }));
      return { id, kind: 'entry' as const, vkVersion: 1, nonce: base64UrlNoPad(sealed.nonce), ciphertext: base64UrlNoPad(sealed.ciphertext), version, updatedAt: version, deleted: false };
    };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return { db, x, copy };
  }

  it('keeps an older copy, a deleted item served again, and an unreadable copy out of the local store', async () => {
    const { db, copy } = await setUp();
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const c = crypto.randomUUID();
    const pages = [
      [copy(a, '2026-12-01T10:00:00+07:00', 2), copy(b, '2026-12-01T09:00:00+07:00', 3)],
      [{ ...copy(b, '2026-12-01T09:00:00+07:00', 4), nonce: null, ciphertext: null, deleted: true }],
      [copy(a, '2026-12-01T09:00:00+07:00', 5), copy(b, '2026-12-01T09:00:00+07:00', 6), { ...copy(c, '2026-12-01T09:00:00+07:00', 7), ciphertext: base64UrlNoPad(new Uint8Array(64)) }],
    ];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: pages.shift() ?? [], cursor: 9, more: false })));
    for (let i = 0; i < 3; i++) expect(await syncNow(db)).toBe('synced');
    expect((await db.items.get(a))?.version).toBe(2);
    expect((await db.items.get(b))?.deleted).toBe(true);
    expect(await db.items.get(c)).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith('Ignored an older or unreadable copy of an item');
  });

  it('puts a local change on top of a stale copy that a conflict brings, without merging it', async () => {
    const { db, x, copy } = await setUp();
    const a = crypto.randomUUID();
    const pages = [[copy(a, '2026-12-01T10:00:00+07:00', 2)]];
    const puts: { baseVersion: number; ciphertext: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method !== 'PUT') return Response.json({ items: pages.shift() ?? [], cursor: 9, more: false });
        puts.push(JSON.parse(String(init.body)) as { baseVersion: number; ciphertext: string });
        return puts.length === 1 ? Response.json({ error: 'conflict', current: copy(a, '2026-12-01T09:00:00+07:00', 3) }, { status: 409 }) : Response.json({ version: 4 });
      }),
    );
    expect(await syncNow(db)).toBe('synced');
    await saveEntry(db, x, { id: a, baseVersion: 2 }, { ...SAMPLE, editedAt: '2026-12-01T11:00:00+07:00' });
    expect(await syncNow(db)).toBe('synced');
    expect(await syncNow(db)).toBe('synced');
    expect(puts.map((p) => p.baseVersion)).toEqual([2, 3]);
    expect(puts[1]?.ciphertext).toBe(puts[0]?.ciphertext);
    expect((await db.items.get(a))?.version).toBe(4);
  });
});

describe('rotation proof on pick-up (decision 95)', () => {
  it('adopts a picked-up key only with a valid proof made with the key held here', async () => {
    const db = freshDb();
    const { record } = await device();
    const x = await unlockWithPassphrase(record, PASSPHRASE);
    x.token = { value: 'token', expiresAt: Date.now() / 1000 + 3600 };
    const newKey = generateVaultKey(x.s);
    const vkSeal = base64UrlNoPad(sealVaultKey(x.s, newKey, x.keys.box.publicKey));
    const valid = base64UrlNoPad(rotationProof(x.s, x.vaultKey, newKey, 2));
    const replies = [{}, { rotationProof: base64UrlNoPad(new Uint8Array(32).fill(7)) }, { rotationProof: valid }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'approved', vkSeal, vkVersion: 2, ...replies.shift() })));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await pickUpVaultKey(db, x)).toBe(false);
    expect(await pickUpVaultKey(db, x)).toBe(false);
    expect(x.vkVersion).toBe(1);
    expect(console.warn).toHaveBeenCalledWith('Ignored a vault key without a valid rotation proof');
    expect(await pickUpVaultKey(db, x)).toBe(true);
    expect(x.vkVersion).toBe(2);
    expect(Array.from(x.vaultKey)).toEqual(Array.from(newKey));
  });
});
