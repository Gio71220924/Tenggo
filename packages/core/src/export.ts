// Export builders. Both apps build files here, so iPhone and web produce identical output.
// JSON follows the ExportJson artboard; HTML follows ExportPdfCover and ExportPdfDay.
import { colors, fontFamily, radius, sunGradient } from '@tenggo/ui-tokens';
import { printColors as C, printSpace as P, printType as T } from '@tenggo/ui-tokens/src/print';
import en from '../../../docs/strings/en.json';
import type { Entry } from './payload';

const S = en.exportFile;

export interface ExportOptions {
  /** YYYY-MM-DD, inclusive. */
  from: string;
  to: string;
  /** ISO 8601 with the device's offset, e.g. from `isoWithOffset()`. */
  exportedAt: string;
}

export interface ExportEntry {
  date: string;
  loggedAt: string;
  editedAt: string;
  did: string;
  software: string[];
  softwareNote: string | null;
  instructions: { from: string | null; text: string; done: boolean }[];
}

export interface ExportFile {
  format: 'tenggo-export';
  version: 1;
  exportedAt: string;
  range: { from: string; to: string };
  entries: ExportEntry[];
}

const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Entries in the range, oldest day first. */
const inRange = (entries: Entry[], o: ExportOptions) =>
  entries
    .filter((e) => e.date >= o.from && e.date <= o.to)
    .sort((x, y) => cmp(x.date, y.date) || cmp(x.loggedAt, y.loggedAt) || cmp(x.did, y.did));

/** Decision 3: no instruction `id`, no entry `schema`. */
export function buildExportJson(entries: Entry[], o: ExportOptions): ExportFile {
  return {
    format: 'tenggo-export',
    version: 1,
    exportedAt: o.exportedAt,
    range: { from: o.from, to: o.to },
    entries: inRange(entries, o).map((e) => ({
      date: e.date,
      loggedAt: e.loggedAt,
      editedAt: e.editedAt,
      did: e.did,
      software: [...e.software],
      softwareNote: e.softwareNote,
      instructions: e.instructions.map((i) => ({ from: i.from, text: i.text, done: i.done })),
    })),
  };
}

export const exportJsonText = (entries: Entry[], o: ExportOptions) => `${JSON.stringify(buildExportJson(entries, o), null, 2)}\n`;

export const exportFileName = (from: string, to: string, ext: 'pdf' | 'json') => fill(en.export.fileName, { from, to, ext });

/** Now, as ISO 8601 with this device's offset (`2026-12-04T20:30:00+07:00`). */
export function isoWithOffset(date: Date = new Date()): string {
  const off = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + off * 60_000).toISOString().slice(0, 19);
  const abs = Math.abs(off);
  return `${local}${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// Dates. Day names and month names come from Intl (en-GB); times are read as written, in their own offset.

function dateParts(date: string, weekday: 'long' | 'short', month: 'long' | 'short') {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday, day: 'numeric', month, year: 'numeric' }).formatToParts(
    new Date(`${date.slice(0, 10)}T00:00:00Z`),
  );
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return { weekday: get('weekday'), day: get('day'), month: get('month'), year: get('year') };
}

const fullDate = (d: string) => {
  const p = dateParts(d, 'long', 'long');
  return `${p.day} ${p.month} ${p.year}`;
};

/** "25 to 30 November 2026", "28 November to 3 December 2026", "28 December 2026 to 3 January 2027". */
export function formatRange(from: string, to: string): string {
  if (from === to) return fullDate(from);
  const a = dateParts(from, 'long', 'long');
  const start = from.slice(0, 7) === to.slice(0, 7) ? a.day : from.slice(0, 4) === to.slice(0, 4) ? `${a.day} ${a.month}` : fullDate(from);
  return fill(S.range, { from: start, to: fullDate(to) });
}

/** Decision 14: WIB, WITA, WIT for Indonesia's offsets, otherwise UTC±H[:MM]. */
export function offsetLabel(iso: string): string {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  if (!m || (m[2] === '00' && m[3] === '00')) return 'UTC';
  const named: Record<string, string> = { '+07:00': 'WIB', '+08:00': 'WITA', '+09:00': 'WIT' };
  const offset = `${m[1]}${m[2]}:${m[3]}`;
  return named[offset] ?? `UTC${m[1]}${Number(m[2])}${m[3] === '00' ? '' : `:${m[3]}`}`;
}

const timeOf = (iso: string) => iso.slice(11, 16);

function workdaysIn(from: string, to: string): number {
  let n = 0;
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

// HTML

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const px = (n: number) => `${n}px`;
const font = (t: { size: number; lineHeight: number; weight?: number }) =>
  `font-size:${px(t.size)};line-height:${px(t.lineHeight)}${t.weight ? `;font-weight:${t.weight}` : ''}`;

const accent = colors.light.accent;

/**
 * The export document's only stylesheet, in one <style> element and nowhere else (no style attributes). The web
 * swaps that element for a constructed stylesheet with this text, which its strict CSP allows (decision 68).
 */
export const EXPORT_CSS = `
@page{size:A4;margin:0}
.defs{position:absolute}
*{box-sizing:border-box}
html,body{margin:0;background:${C.paper};color:${C.ink};font-family:${fontFamily.sans};-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,p,dl,dd{margin:0}
.page{width:${px(P.page.width)};min-height:${px(P.page.height)};padding:${px(P.page.top)} ${px(P.page.side)} ${px(P.page.bottom)};display:flex;flex-direction:column;break-after:page}
.page:last-child{break-after:auto}
header,footer{display:flex;justify-content:space-between;${font({ ...T.label, weight: 400 })};color:${C.inkMuted}}
header{align-items:center;padding-bottom:${px(P.rule)};border-bottom:1px solid ${C.rule}}
footer{gap:${px(P.footerGap)};padding-top:${px(P.rule)};border-top:1px solid ${C.rule}}
footer span:last-child{flex-shrink:0}
.brand{display:flex;align-items:center;gap:${px(P.brandGap)};font-weight:${T.label.weight};color:${colors.light.accentInk}}
main{flex-grow:1;display:flex;flex-direction:column}
.cover main{gap:${px(P.cover.gap)};padding:${px(P.cover.top)} 0 ${px(P.mainBottom)}}
.day main{gap:${px(P.day.gap)};padding:${px(P.day.top)} 0 ${px(P.mainBottom)}}
.cover .heading{display:flex;flex-direction:column;gap:${px(P.cover.headingGap)}}
.day .heading{display:flex;flex-direction:column;gap:${px(P.day.headingGap)}}
.bar{width:${px(P.accentBar.width)};height:${px(P.accentBar.height)};border-radius:${px(P.markRadius)};background:${accent}}
.cover h1{margin-top:${px(P.cover.titleTop)};${font(T.coverTitle)};letter-spacing:${px(T.coverTitle.letterSpacing)}}
.day h1{${font(T.dayTitle)}}
.lead{${font(T.lead)};color:${C.inkMuted}}
.meta{${font({ ...T.small, weight: 400 })};color:${C.inkMuted}}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:${px(P.stat.gap)}}
.stats div{padding:${px(P.stat.padding)};border:1px solid ${C.rule};border-radius:${px(radius.md)}}
dt{${font({ ...T.label, weight: 400 })};color:${C.inkMuted}}
dd{margin-top:${px(P.stat.valueTop)};${font(T.stat)}}
dd span{${font(T.small)};color:${C.inkMuted}}
section{display:flex;flex-direction:column;gap:${px(P.section.gap)}}
section.table{gap:${px(P.section.tableGap)}}
h2{display:flex;align-items:center;gap:${px(P.section.gap)};${font(T.section)}}
.day h2::before{content:"";width:${px(P.sectionMark.width)};height:${px(P.sectionMark.height)};border-radius:${px(P.markRadius)};background:${accent}}
.text{max-width:${px(P.textMaxWidth)};${font(T.body)};white-space:pre-wrap}
.line{${font(T.body)}}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th{text-align:left;padding:${px(P.cell.headY)} ${px(P.cell.x)};border-bottom:1px solid ${C.ink};${font(T.label)};color:${C.inkMuted}}
td{padding:${px(P.cell.y)} ${px(P.cell.x)};border-bottom:1px solid ${C.rule};${font({ ...T.small, weight: 400 })};vertical-align:top}
td:first-child{font-weight:${T.label.weight}}
.clip{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.num{text-align:right}
.w-date{width:${px(P.col.date)}}.w-page{width:${px(P.col.page)}}.w-from{width:${px(P.col.from)}}.w-status{width:${px(P.col.status)}}
`;

/** Logo mark from the artboards; the sun gradient and its mask are defined once per document. */
const logoDefs = `<svg class="defs" width="0" height="0" aria-hidden="true"><defs><linearGradient id="tg-sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sunGradient[0]}"/><stop offset="1" stop-color="${sunGradient[1]}"/></linearGradient><mask id="tg-sun-cut" maskUnits="userSpaceOnUse" x="60" y="58" width="26" height="26"><rect x="60" y="58" width="26" height="22" fill="${C.paper}"/></mask></defs></svg>`;
const logo = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 100 100"><g stroke="currentColor" stroke-linecap="round" fill="none"><line x1="27" y1="26" x2="69" y2="26" stroke-width="12"/><line x1="48" y1="26" x2="48" y2="73" stroke-width="14"/></g><circle cx="73" cy="71" r="11" fill="url(#tg-sun)" mask="url(#tg-sun-cut)"/></svg>`;

function page(kind: 'cover' | 'day', range: string, n: number, total: number, body: string): string {
  return `<div class="page ${kind}"><header><span class="brand">${logo} ${esc(en.common.appName)}</span><span>${esc(fill(S.header, { range }))}</span></header><main>${body}</main><footer><span>${esc(S.footer)}</span><span>${esc(fill(S.pageOf, { page: n, total }))}</span></footer></div>`;
}

function coverBody(days: Entry[], o: ExportOptions, range: string): string {
  const instructions = days.flatMap((e) => e.instructions);
  const open = instructions.filter((i) => !i.done).length;
  const exported = fill(S.datetime, { date: fullDate(o.exportedAt), time: timeOf(o.exportedAt), zone: offsetLabel(o.exportedAt) });
  const stat = (label: string, value: string) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  const rows = days
    .map((e, i) => {
      const p = dateParts(e.date, 'short', 'short');
      return `<tr><td>${esc(`${p.weekday} ${p.day} ${p.month}`)}</td><td class="clip">${esc(e.did)}</td><td class="num">${i + 2}</td></tr>`;
    })
    .join('');
  return (
    `<div class="heading"><span class="bar"></span><h1>${esc(S.title)}</h1><p class="lead">${esc(range)}</p><p class="meta">${esc(fill(S.exported, { datetime: exported }))}</p></div>` +
    `<dl class="stats">${stat(S.statEntries, String(days.length))}${stat(S.statWorkdays, String(workdaysIn(o.from, o.to)))}${stat(
      S.statInstructions,
      `${instructions.length}${open > 0 ? ` <span>${esc(fill(S.statOpen, { count: open }))}</span>` : ''}`,
    )}</dl>` +
    `<section class="table"><h2>${esc(S.contents)}</h2><table><thead><tr><th class="w-date">${esc(S.colDate)}</th><th>${esc(S.colDid)}</th><th class="w-page num">${esc(S.colPage)}</th></tr></thead><tbody>${rows}</tbody></table></section>`
  );
}

function dayBody(e: Entry): string {
  const p = dateParts(e.date, 'long', 'long');
  const parts = [
    `<div class="heading"><h1>${esc(`${p.weekday}, ${p.day} ${p.month} ${p.year}`)}</h1><p class="meta">${esc(fill(S.dayMeta, { time: timeOf(e.loggedAt), edited: timeOf(e.editedAt) }))}</p></div>`,
    `<section><h2>${esc(S.did)}</h2><p class="text">${esc(e.did)}</p></section>`,
  ];
  if (e.software.length > 0) {
    const note = e.softwareNote ? `<p class="meta">${esc(fill(S.whatFor, { text: e.softwareNote }))}</p>` : '';
    parts.push(`<section><h2>${esc(S.software)}</h2><p class="line">${esc(e.software.join(', '))}</p>${note}</section>`);
  }
  if (e.instructions.length > 0) {
    const rows = e.instructions
      .map((i) => `<tr><td>${esc(i.from ?? '')}</td><td>${esc(i.text)}</td><td>${esc(i.done ? S.statusDone : S.statusOpen)}</td></tr>`)
      .join('');
    parts.push(
      `<section class="table"><h2>${esc(S.instructions)}</h2><table><thead><tr><th class="w-from">${esc(S.colFrom)}</th><th>${esc(S.colInstruction)}</th><th class="w-status">${esc(S.colStatus)}</th></tr></thead><tbody>${rows}</tbody></table></section>`,
    );
  }
  return parts.join('');
}

/**
 * One HTML document: a cover page, then one page per day (decision 15: the contents assume one page per
 * day). Loads nothing from the network (decision 12). Print it with expo-print on iPhone or the browser's
 * print view on web.
 */
export function buildExportHtml(entries: Entry[], o: ExportOptions): string {
  const days = inRange(entries, o);
  const range = formatRange(o.from, o.to);
  const total = days.length + 1;
  const pages = [page('cover', range, 1, total, coverBody(days, o, range)), ...days.map((e, i) => page('day', range, i + 2, total, dayBody(e)))];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(fill(S.header, { range }))}</title><style>${EXPORT_CSS}</style></head><body>${logoDefs}${pages.join('')}</body></html>`;
}
