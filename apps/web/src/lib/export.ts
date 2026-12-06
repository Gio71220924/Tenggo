// JSON export on the web (WebExport artboard): pick a range, build the file in packages/core, download it.
// The file is decrypted and never leaves the browser except as the user's own download.
import { exportFileName, exportJsonText, isoWithOffset, type Entry } from '@tenggo/core';

export type RangeKind = 'all' | 'month' | 'custom';

/** Inclusive YYYY-MM-DD range, or null when it cannot hold an entry. */
export function exportRange(kind: RangeKind, dates: string[], today: string, custom: { from: string; to: string }): { from: string; to: string } | null {
  const sorted = [...dates].sort();
  const range =
    kind === 'all' ? { from: sorted[0] ?? '', to: sorted.at(-1) ?? '' } : kind === 'month' ? { from: `${today.slice(0, 7)}-01`, to: today } : custom;
  if (!range.from || !range.to || range.from > range.to) return null;
  return dates.some((d) => d >= range.from && d <= range.to) ? range : null;
}

export function downloadJson(entries: Entry[], range: { from: string; to: string }) {
  const text = exportJsonText(entries, { ...range, exportedAt: isoWithOffset(new Date()) });
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(range.from, range.to, 'json');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
