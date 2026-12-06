// Merge rules: spec "Sync and conflicts" plus docs/decisions.md 5 to 10.
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  loadSodium,
  mergeAppLists,
  mergeEntryConflict,
  mergeSameDayEntries,
  pickDayOffs,
  type AppList,
  type Entry,
  type Instruction,
  type Sodium,
} from '../src/index';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ins = (n: number, over: Partial<Instruction> = {}): Instruction => ({ id: ID(n), from: 'Lead', text: `Task ${n}`, done: false, ...over });

const entry = (over: Partial<Entry> = {}): Entry => ({
  schema: 1,
  date: '2026-11-30',
  loggedAt: '2026-11-30T17:42:00+07:00',
  editedAt: '2026-11-30T17:48:00+07:00',
  did: 'Did A',
  software: ['Python'],
  softwareNote: null,
  instructions: [],
  ...over,
});

/** The tie-break hash: SHA-256 of the canonical JSON of the fields the winner decides. */
const tieHash = (e: Entry) =>
  createHash('sha256').update(canonicalJson({ did: e.did, software: e.software, softwareNote: e.softwareNote })).digest('hex');

let s: Sodium;
beforeAll(async () => {
  s = await loadSodium();
});

describe('entry conflict (same item edited on two devices)', () => {
  it('takes every text field from the later editedAt; software is not unioned', () => {
    const a = entry({ did: 'Old', software: ['Python', 'Jupyter'], softwareNote: 'note A' });
    const b = entry({ editedAt: '2026-11-30T18:10:00+07:00', did: 'New', software: ['Excel'], softwareNote: null });
    const merged = mergeEntryConflict(s, a, b);
    expect(merged.did).toBe('New');
    expect(merged.software).toEqual(['Excel']);
    expect(merged.softwareNote).toBeNull();
    expect(merged.editedAt).toBe(b.editedAt);
  });

  it('compares editedAt as instants, across offsets', () => {
    const a = entry({ editedAt: '2026-11-30T17:59:00+07:00', did: 'Jakarta' });
    const b = entry({ editedAt: '2026-11-30T11:00:00Z', did: 'UTC' }); // 18:00 in Jakarta
    expect(mergeEntryConflict(s, a, b).did).toBe('UTC');
    expect(mergeEntryConflict(s, b, a).did).toBe('UTC');
  });

  it('breaks an exact editedAt tie by the smaller hash, the same on every device', () => {
    const a = entry({ did: 'Version A' });
    const b = entry({ did: 'Version B' });
    const winner = tieHash(a) < tieHash(b) ? a : b;
    expect(mergeEntryConflict(s, a, b).did).toBe(winner.did);
    expect(mergeEntryConflict(s, b, a).did).toBe(winner.did);
  });

  it('a tie stays decided when the merged result meets an old version again', () => {
    const a = entry({ did: 'Version A', instructions: [ins(1)] });
    const b = entry({ did: 'Version B', instructions: [ins(2, { done: true })] });
    const once = mergeEntryConflict(s, a, b);
    expect(mergeEntryConflict(s, once, a)).toEqual(once);
    expect(mergeEntryConflict(s, once, b)).toEqual(once);
    expect(mergeEntryConflict(s, once, once)).toEqual(once);
  });

  it('merges instructions by id: union, done wins, text and from from the later entry', () => {
    const a = entry({ instructions: [ins(1, { text: 'old text', from: null, done: true }), ins(2)] });
    const b = entry({ editedAt: '2026-11-30T19:00:00+07:00', instructions: [ins(3), ins(1, { text: 'new text', from: 'PM' })] });
    expect(mergeEntryConflict(s, a, b).instructions).toEqual([ins(3), ins(1, { text: 'new text', from: 'PM', done: true }), ins(2)]);
    expect(mergeEntryConflict(s, b, a)).toEqual(mergeEntryConflict(s, a, b));
  });

  it('an instruction deleted on one side comes back (accepted for v1)', () => {
    const a = entry({ instructions: [ins(1), ins(2)] });
    const b = entry({ editedAt: '2026-11-30T19:00:00+07:00', instructions: [ins(1)] });
    expect(mergeEntryConflict(s, a, b).instructions.map((i) => i.id)).toEqual([ID(1), ID(2)]);
  });

  it('keeps the earliest loggedAt', () => {
    const a = entry({ loggedAt: '2026-11-30T17:42:00+07:00' });
    const b = entry({ loggedAt: '2026-11-30T17:50:00+07:00', editedAt: '2026-11-30T19:00:00+07:00' });
    expect(mergeEntryConflict(s, a, b).loggedAt).toBe(a.loggedAt);
  });
});

describe('two entries on the same date', () => {
  const older = { id: ID(900), entry: entry({ loggedAt: '2026-11-30T09:00:00+07:00', editedAt: '2026-11-30T09:05:00+07:00', did: 'Morning', instructions: [ins(1)] }) };
  const newer = { id: ID(100), entry: entry({ loggedAt: '2026-11-30T17:00:00+07:00', editedAt: '2026-11-30T17:05:00+07:00', did: 'Evening', instructions: [ins(2)] }) };

  it('keeps the older id (earliest loggedAt), tombstones the newer, merges the content', () => {
    const result = mergeSameDayEntries(s, [newer, older]);
    expect(result.keep.id).toBe(older.id);
    expect(result.tombstone).toEqual([newer.id]);
    expect(result.keep.entry.did).toBe('Evening');
    expect(result.keep.entry.loggedAt).toBe(older.entry.loggedAt);
    expect(result.keep.entry.instructions.map((i) => i.id).sort()).toEqual([ID(1), ID(2)]);
  });

  it('breaks a loggedAt tie by the smaller id', () => {
    const tied = { ...newer, entry: { ...newer.entry, loggedAt: older.entry.loggedAt } };
    expect(mergeSameDayEntries(s, [older, tied]).keep.id).toBe(ID(100));
  });

  it('is idempotent: any device, any order, the same result', () => {
    const third = { id: ID(500), entry: entry({ loggedAt: '2026-11-30T12:00:00+07:00', editedAt: '2026-11-30T12:00:00+07:00', did: 'Noon', instructions: [ins(3, { done: true })] }) };
    const first = mergeSameDayEntries(s, [older, newer, third]);
    expect(mergeSameDayEntries(s, [third, newer, older])).toEqual(first);
    expect(mergeSameDayEntries(s, [newer, third, older])).toEqual(first);
    expect(first.tombstone.sort()).toEqual([ID(100), ID(500)]);
    expect(mergeSameDayEntries(s, [first.keep, older])).toEqual({ keep: first.keep, tombstone: [] });
  });

  it('a single entry is kept as is', () => {
    expect(mergeSameDayEntries(s, [older])).toEqual({ keep: older, tombstone: [] });
  });
});

describe('app_list', () => {
  const a: AppList = { schema: 1, editedAt: '2026-11-30T10:00:00+07:00', apps: ['Python', 'vs code', 'Excel'] };
  const b: AppList = { schema: 1, editedAt: '2026-11-30T11:00:00+07:00', apps: ['VS Code', 'Figma'] };

  it('unions both lists, case-insensitively, keeping the first spelling', () => {
    const merged = mergeAppLists(s, a, b);
    expect(merged.apps).toEqual(['VS Code', 'Figma', 'Python', 'Excel']);
    expect(merged.editedAt).toBe(b.editedAt);
    expect(mergeAppLists(s, b, a)).toEqual(merged);
    expect(mergeAppLists(s, merged, a)).toEqual(merged);
  });

  it('a removed app comes back (accepted for v1)', () => {
    const removed: AppList = { ...a, editedAt: '2026-11-30T12:00:00+07:00', apps: ['Python'] };
    expect(mergeAppLists(s, a, removed).apps).toEqual(['Python', 'vs code', 'Excel']);
  });

  it('breaks an editedAt tie the same way on every device', () => {
    const tied: AppList = { ...b, editedAt: a.editedAt };
    expect(mergeAppLists(s, a, tied)).toEqual(mergeAppLists(s, tied, a));
  });
});

describe('day_off', () => {
  const off = (id: number, date: string, createdAt: string) => ({ id: ID(id), dayOff: { schema: 1 as const, date, createdAt } });

  it('keeps one day_off per date: the earliest createdAt, then the smaller id', () => {
    const items = [
      off(3, '2026-12-01', '2026-12-01T09:00:00+07:00'),
      off(2, '2026-12-01', '2026-12-01T08:00:00+07:00'),
      off(1, '2026-12-01', '2026-12-01T08:00:00+07:00'),
      off(4, '2026-12-02', '2026-12-02T08:00:00+07:00'),
    ];
    expect(pickDayOffs(items, []).tombstone.sort()).toEqual([ID(2), ID(3)]);
  });

  it('an entry wins over a day_off on the same date', () => {
    const items = [off(1, '2026-12-01', '2026-12-01T08:00:00+07:00'), off(2, '2026-12-02', '2026-12-02T08:00:00+07:00')];
    expect(pickDayOffs(items, ['2026-12-01']).tombstone).toEqual([ID(1)]);
  });
});
