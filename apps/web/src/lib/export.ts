// Export on the web (WebExport artboard): pick a range, build the file in packages/core, then download the JSON or
// print the PDF document.
// The file is decrypted and never leaves the browser except as the user's own download.
import { EXPORT_CSS, buildExportHtml, exportFileName, exportJsonText, isoWithOffset, type Entry } from '@tenggo/core';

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

/**
 * PDF: core's export document in a hidden same-origin frame, then the browser's print view (Save as PDF). The CSP
 * forbids its <style> element, so that element goes and the same text is applied as a constructed stylesheet
 * (decision 68). The frame goes once the print view closes.
 */
/** The print frame holds the decrypted export: it goes after printing, and on lock, wipe and Switch (decision 90). */
export const clearPrintFrame = () => document.getElementById('tenggo-print')?.remove();

export function printPdf(entries: Entry[], range: { from: string; to: string }) {
  clearPrintFrame();
  const frame = document.createElement('iframe');
  frame.id = 'tenggo-print';
  frame.title = exportFileName(range.from, range.to, 'pdf');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0', visibility: 'hidden' });
  frame.srcdoc = buildExportHtml(entries, { ...range, exportedAt: isoWithOffset(new Date()) }).replace(`<style>${EXPORT_CSS}</style>`, '');
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    const win = frame.contentWindow as (Window & typeof globalThis) | null;
    if (!doc || !win) return;
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync(EXPORT_CSS);
    doc.adoptedStyleSheets = [sheet];
    win.addEventListener('afterprint', () => frame.remove(), { once: true });
    win.print();
  });
  document.body.append(frame);
}
