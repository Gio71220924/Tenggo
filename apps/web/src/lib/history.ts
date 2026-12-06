// History helpers: month grid, search and logged or missed days.
import type { Entry } from '@tenggo/core';
import { addDays, isWorkday } from './dates';

/** "2026-11" → the month's dates, led by nulls so the first falls on its weekday (Monday first). */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const lead = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) cells.push(d);
  return cells;
}

export function shiftMonth(month: string, by: number): string {
  const d = new Date(`${month}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}

/** "November 2026". */
export const monthTitle = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));

/** Search runs on decrypted data in memory: what was done, apps, "What for", instructions and who gave them. */
export function matches(e: Entry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [e.did, ...e.software, e.softwareNote ?? '', ...e.instructions.flatMap((i) => [i.text, i.from ?? ''])].join('\n').toLowerCase().includes(q);
}

export const hasOpenInstructions = (e: Entry) => e.instructions.some((i) => !i.done);

/** A workday before today, on or after the first entry, with nothing written. */
export function dayState(date: string, logged: Set<string>, today: string, firstEntry: string | null): 'logged' | 'missed' | null {
  if (logged.has(date)) return 'logged';
  if (firstEntry && date >= firstEntry && date < today && isWorkday(date)) return 'missed';
  return null;
}

/** Workdays logged in the month, out of its workdays so far. */
export function monthProgress(month: string, logged: Set<string>, today: string) {
  const days = monthCells(month).filter((d): d is string => d !== null && isWorkday(d) && d <= today);
  return { logged: days.filter((d) => logged.has(d)).length, total: days.length };
}
