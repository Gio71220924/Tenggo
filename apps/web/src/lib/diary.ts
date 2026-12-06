// Decrypted diary state, rebuilt from local storage (hard rule 7: screens never wait on the network).
import {
  base64UrlNoPad,
  decryptItem,
  encryptItem,
  enqueue,
  enqueueDelete,
  fromBase64Url,
  isEmptyEntry,
  localView,
  mergeSameDayEntries,
  parseAppList,
  parseEntry,
  undoDelete,
  UNDO_WINDOW_MS,
  type AppList,
  type Entry,
  type ItemKind,
} from '@tenggo/core';
import { syncStore, type TenggoDb } from './db';
import type { Session } from './session';

export interface EntryRecord {
  id: string;
  entry: Entry;
  baseVersion: number;
  pending: boolean;
}

export interface Diary {
  /** Newest date first. */
  entries: EntryRecord[];
  appList: { id: string; list: AppList; baseVersion: number } | null;
}

export async function loadDiary(db: TenggoDb, x: Session): Promise<Diary> {
  const view = localView(await db.items.toArray(), await syncStore(db).outbox());
  const entries: EntryRecord[] = [];
  let appList: Diary['appList'] = null;
  for (const r of view) {
    let payload: unknown;
    try {
      payload = JSON.parse(decryptItem(x.s, x.vaultKey, { id: r.id, kind: r.kind, vkVersion: r.vkVersion, schema: 1 }, fromBase64Url(r.nonce), fromBase64Url(r.ciphertext)));
      if (r.kind === 'entry') entries.push({ id: r.id, entry: parseEntry(payload), baseVersion: r.baseVersion, pending: r.pending });
      else if (r.kind === 'app_list') appList = { id: r.id, list: parseAppList(payload), baseVersion: r.baseVersion };
    } catch {
      // crypto-spec §2: never shown as empty; skipped until the next sync. No content in the log.
      console.warn('Skipped an item that could not be read');
    }
  }
  entries.sort((a, b) => (a.entry.date < b.entry.date ? 1 : a.entry.date > b.entry.date ? -1 : 0));
  return { entries, appList };
}

async function write(db: TenggoDb, x: Session, id: string, kind: ItemKind, payload: unknown, baseVersion: number, now: number) {
  const sealed = encryptItem(x.s, x.vaultKey, { id, kind, vkVersion: x.vkVersion, schema: 1 }, JSON.stringify(payload));
  await enqueue(syncStore(db), {
    id,
    kind,
    op: 'put',
    baseVersion,
    vkVersion: x.vkVersion,
    nonce: base64UrlNoPad(sealed.nonce),
    ciphertext: base64UrlNoPad(sealed.ciphertext),
    notBefore: 0,
    queuedAt: now,
  });
}

/** Saves an entry to the outbox. A new entry with all three answers empty is not created (decision 7). */
export async function saveEntry(db: TenggoDb, x: Session, record: { id: string; baseVersion: number } | null, entry: Entry, now = Date.now()) {
  if (!record && isEmptyEntry(entry)) return null;
  const id = record?.id ?? crypto.randomUUID();
  await write(db, x, id, 'entry', entry, record?.baseVersion ?? 0, now);
  return id;
}

export async function saveAppList(db: TenggoDb, x: Session, current: Diary['appList'], apps: string[], now = Date.now()) {
  const id = current?.id ?? crypto.randomUUID();
  const list: AppList = { schema: 1, editedAt: new Date(now).toISOString(), apps };
  await write(db, x, id, 'app_list', list, current?.baseVersion ?? 0, now);
  return id;
}

/**
 * Decision 10: two entries for one date (made offline on two devices) merge into the older id; the newer is
 * tombstoned at once. Returns whether anything was merged.
 */
export async function mergeDuplicateDays(db: TenggoDb, x: Session, diary: Diary, now = Date.now()): Promise<boolean> {
  const byDate = new Map<string, EntryRecord[]>();
  for (const r of diary.entries) byDate.set(r.entry.date, [...(byDate.get(r.entry.date) ?? []), r]);
  let merged = false;
  for (const group of byDate.values()) {
    if (group.length < 2) continue;
    const { keep, tombstone } = mergeSameDayEntries(x.s, group.map((g) => ({ id: g.id, entry: g.entry })));
    const base = (id: string) => group.find((g) => g.id === id)?.baseVersion ?? 0;
    await write(db, x, keep.id, 'entry', keep.entry, base(keep.id), now);
    // Not an Undo-able delete: back-date it past the window so it goes out with the next push.
    for (const id of tombstone) await enqueueDelete(syncStore(db), { id, kind: 'entry', vkVersion: x.vkVersion }, base(id), now - UNDO_WINDOW_MS);
    merged = true;
  }
  return merged;
}

export const deleteEntry = (db: TenggoDb, x: Session, record: EntryRecord, now = Date.now()) =>
  enqueueDelete(syncStore(db), { id: record.id, kind: 'entry', vkVersion: x.vkVersion }, record.baseVersion, now);

export const undoDeleteEntry = (db: TenggoDb, id: string) => undoDelete(syncStore(db), id);
