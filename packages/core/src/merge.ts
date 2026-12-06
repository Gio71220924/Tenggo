// Conflict and duplicate merges. Spec "Sync and conflicts" plus docs/decisions.md 5 to 10.
// Every function gives the same result whatever the argument order, so two devices agree.
import { toHex, utf8 } from './bytes';
import { canonicalJson, type AppList, type DayOff, type Entry, type Instruction } from './payload';
import type { Sodium } from './sodium';

const instant = (iso: string) => Date.parse(iso);
const sha256 = (s: Sodium, value: unknown) => toHex(s.crypto_hash_sha256(utf8(canonicalJson(value))));
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Positive when `a` should win: the larger number, or the smaller hash. */
const bySmaller = (a: string, b: string) => -cmpStr(a, b);

const textFields = (e: Entry) => ({ did: e.did, software: e.software, softwareNote: e.softwareNote });

/**
 * Decision 8. Positive when `a` wins. Order: later editedAt; then the smaller SHA-256 of the canonical JSON
 * of the text fields the winner decides; then more instructions; then the smaller hash of the whole payload.
 * Hashing only the decided fields (not the whole payload) keeps a merged result the winner when it meets
 * either old version again, since the instruction union changes the payload but not those fields.
 */
function compareEntries(s: Sodium, a: Entry, b: Entry): { order: number; textTie: boolean } {
  const byTime = instant(a.editedAt) - instant(b.editedAt);
  if (byTime !== 0) return { order: byTime, textTie: false };
  const byText = bySmaller(sha256(s, textFields(a)), sha256(s, textFields(b)));
  if (byText !== 0) return { order: byText, textTie: false };
  const byCount = a.instructions.length - b.instructions.length;
  return { order: byCount !== 0 ? byCount : bySmaller(sha256(s, a), sha256(s, b)), textTie: true };
}

/**
 * Decision 9: union by id; `done` if either side marked it; `from` and `text` from the winner. When the
 * text fields tie exactly, each instruction takes the version with the smaller hash instead, so the choice
 * never depends on which copy is called the winner. Order: the winner's list, then the loser's extras.
 */
function mergeInstructions(s: Sodium, win: Instruction[], lose: Instruction[], textTie: boolean): Instruction[] {
  const other = new Map(lose.map((i) => [i.id, i]));
  const merged = win.map((w) => {
    const l = other.get(w.id);
    if (!l) return w;
    const words = textTie && sha256(s, { from: l.from, text: l.text }) < sha256(s, { from: w.from, text: w.text }) ? l : w;
    return { id: w.id, from: words.from, text: words.text, done: w.done || l.done };
  });
  const seen = new Set(win.map((i) => i.id));
  return [...merged, ...lose.filter((i) => !seen.has(i.id))];
}

const earlier = (a: string, b: string) => {
  const d = instant(a) - instant(b);
  return d < 0 || (d === 0 && a <= b) ? a : b;
};

/** The same entry item edited on two devices (a 409 on push). */
export function mergeEntryConflict(s: Sodium, a: Entry, b: Entry): Entry {
  const { order, textTie } = compareEntries(s, a, b);
  const [win, lose] = order >= 0 ? [a, b] : [b, a];
  return {
    ...win,
    loggedAt: earlier(a.loggedAt, b.loggedAt),
    instructions: mergeInstructions(s, win.instructions, lose.instructions, textTie),
  };
}

export interface EntryItem {
  id: string;
  entry: Entry;
}

/** Older first: earliest loggedAt, then the smaller id. */
const olderFirst = (x: EntryItem, y: EntryItem) => instant(x.entry.loggedAt) - instant(y.entry.loggedAt) || cmpStr(x.id, y.id);

/**
 * Decision 10: several entry items for one date. Keeps the oldest id with the merged content and returns
 * the other ids to tombstone. Folding in a fixed order makes the result independent of the input order.
 */
export function mergeSameDayEntries(s: Sodium, items: EntryItem[]): { keep: EntryItem; tombstone: string[] } {
  const [first, ...rest] = [...items].sort(olderFirst);
  if (!first) throw new RangeError('No entries to merge');
  const entry = rest.reduce((acc, x) => mergeEntryConflict(s, acc, x.entry), first.entry);
  const tombstone = [...new Set(rest.map((x) => x.id))].filter((id) => id !== first.id);
  return { keep: { id: first.id, entry }, tombstone };
}

/**
 * Decision 5: union of both lists, compared case-insensitively, the first spelling kept. The winner's list
 * comes first: later editedAt, then the longer list, then the smaller hash.
 */
export function mergeAppLists(s: Sodium, a: AppList, b: AppList): AppList {
  const order = instant(a.editedAt) - instant(b.editedAt) || a.apps.length - b.apps.length || bySmaller(sha256(s, a), sha256(s, b));
  const [win, lose] = order >= 0 ? [a, b] : [b, a];
  const seen = new Set<string>();
  const apps = [...win.apps, ...lose.apps].filter((app) => {
    const key = app.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { schema: 1, editedAt: win.editedAt, apps };
}

export interface DayOffItem {
  id: string;
  dayOff: DayOff;
}

/**
 * Decision 6: one day_off per date (earliest createdAt, then the smaller id), and none on a date that has
 * an entry. Returns the ids to tombstone.
 */
export function pickDayOffs(items: DayOffItem[], entryDates: Iterable<string>): { tombstone: string[] } {
  const logged = new Set(entryDates);
  const kept = new Map<string, DayOffItem>();
  const tombstone: string[] = [];
  const sorted = [...items].sort((x, y) => instant(x.dayOff.createdAt) - instant(y.dayOff.createdAt) || cmpStr(x.id, y.id));
  for (const item of sorted) {
    if (logged.has(item.dayOff.date) || kept.has(item.dayOff.date)) tombstone.push(item.id);
    else kept.set(item.dayOff.date, item);
  }
  return { tombstone };
}
