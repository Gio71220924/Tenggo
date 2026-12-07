// Export builders: JSON matches the ExportJson artboard; HTML follows ExportPdfCover and ExportPdfDay.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../docs/strings/en.json';
import {
  EXPORT_CSS,
  buildExportHtml,
  buildExportJson,
  exportFileName,
  exportJsonText,
  formatRange,
  isoWithOffset,
  offsetLabel,
  type Entry,
} from '../src/index';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (date: string, did: string, rest: Partial<Entry> = {}): Entry => ({
  schema: 1,
  date,
  loggedAt: `${date}T17:42:00+07:00`,
  editedAt: `${date}T17:48:00+07:00`,
  did,
  software: ['VS Code'],
  softwareNote: null,
  instructions: [],
  ...rest,
});

// The four days on the export artboards (25 to 30 November 2026), plus one outside the range.
const entries: Entry[] = [
  day('2026-11-30', 'Retrained the scoring baseline on the cleaned dataset. Wrote handover notes for the OCR pipeline so the next person can rerun it without me.', {
    software: ['Python', 'Jupyter', 'VS Code'],
    softwareNote: 'Jupyter for the retraining runs',
    instructions: [{ id: ID(4), from: 'Lead', text: "Share the retrained model metrics with the team before Wednesday's standup.", done: false }],
  }),
  day('2026-11-26', 'Set up a local LLM for the document Q&A demo', { instructions: [{ id: ID(2), from: null, text: 'Prepare the demo', done: true }] }),
  day('2026-11-24', 'Outside the range'),
  day('2026-11-25', 'Reviewed capstone team progress, fixed an API auth bug', { instructions: [{ id: ID(1), from: 'Lead', text: 'Send review notes', done: true }] }),
  day('2026-11-27', 'Client call on email triage rules, drafted test cases', { instructions: [{ id: ID(3), from: 'Client', text: 'Share test cases', done: false }] }),
];
const range = { from: '2026-11-25', to: '2026-11-30', exportedAt: '2026-12-04T20:30:00+07:00' };

/** The JSON shown on the ExportJson artboard. */
function artboardJson(): unknown {
  const html = readFileSync(new URL('../../../docs/design/screens/ExportJson.dc.html', import.meta.url), 'utf8');
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '';
  return JSON.parse(pre.replace(/&#123;/g, '{').replace(/&#125;/g, '}').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

/** Same keys in the same order at every level; strings shortened with " ..." on the artboard match by prefix. */
function expectFieldForField(actual: unknown, expected: unknown, path = '$'): void {
  if (typeof expected === 'string' && expected.endsWith(' ...')) {
    expect(typeof actual, path).toBe('string');
    expect((actual as string).startsWith(expected.slice(0, -4)), path).toBe(true);
  } else if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    expect((actual as unknown[]).length, path).toBe(expected.length);
    expected.forEach((x, i) => expectFieldForField((actual as unknown[])[i], x, `${path}[${i}]`));
  } else if (expected !== null && typeof expected === 'object') {
    expect(Object.keys(actual as object), path).toEqual(Object.keys(expected));
    for (const [k, v] of Object.entries(expected)) expectFieldForField((actual as Record<string, unknown>)[k], v, `${path}.${k}`);
  } else {
    expect(actual, path).toEqual(expected);
  }
}

describe('JSON export', () => {
  it('matches the ExportJson artboard field for field', () => {
    const onlyLastDay = entries.filter((e) => e.date === '2026-11-30');
    expectFieldForField(buildExportJson(onlyLastDay, range), artboardJson());
  });

  it('keeps the range, sorts by date, drops instruction ids and entry schema', () => {
    const file = buildExportJson(entries, range);
    expect(file.entries.map((e) => e.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30']);
    for (const e of file.entries) {
      expect(e).not.toHaveProperty('schema');
      for (const i of e.instructions) expect(i).not.toHaveProperty('id');
    }
  });

  it('writes instructions as a list and softwareNote as null', () => {
    const file = buildExportJson([day('2026-11-25', 'x')], range);
    expect(file.entries[0]?.instructions).toEqual([]);
    expect(file.entries[0]?.softwareNote).toBeNull();
  });

  it('text form is the same object, pretty-printed', () => {
    expect(JSON.parse(exportJsonText(entries, range))).toEqual(buildExportJson(entries, range));
  });

  it('file names come from export.fileName', () => {
    expect(en.export.fileName).toBe('tenggo-{from}-to-{to}.{ext}');
    expect(exportFileName('2026-11-25', '2026-11-30', 'json')).toBe('tenggo-2026-11-25-to-2026-11-30.json');
  });
});

describe('HTML export', () => {
  const html = buildExportHtml(entries, range);

  it('is the same for the same entries, and carries what the JSON carries', () => {
    expect(buildExportHtml([...entries].reverse(), range)).toBe(html);
    expect(exportJsonText([...entries].reverse(), range)).toBe(exportJsonText(entries, range));
    for (const e of buildExportJson(entries, range).entries) {
      expect(html).toContain(e.did.replace(/&/g, '&amp;'));
      for (const i of e.instructions) expect(html).toContain(i.text.replace(/'/g, '&#39;'));
    }
    expect(html).not.toContain('Outside the range');
  });

  it('has one stylesheet, exactly EXPORT_CSS, and no style attribute, so the web can apply it through CSSOM', () => {
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect(html).toContain(`<style>${EXPORT_CSS}</style>`);
    expect(html).not.toMatch(/\sstyle=/);
  });

  it('cover page: range, export time, counts, contents with page numbers', () => {
    expect(html).toContain('Work diary, 25 to 30 November 2026');
    expect(html).toContain('Exported 4 December 2026, 20:30 (WIB)');
    expect(html).toMatch(/Entries<\/dt><dd[^>]*>4</);
    expect(html).toMatch(/Workdays in range<\/dt><dd[^>]*>4</);
    expect(html).toMatch(/Instructions<\/dt><dd[^>]*>4 <span[^>]*>2 still open</);
    expect(html).toMatch(/Wed 25 Nov<\/td><td[^>]*>Reviewed capstone[^<]*<\/td><td[^>]*>2</);
    expect(html).toMatch(/Mon 30 Nov<\/td><td[^>]*>Retrained[^<]*<\/td><td[^>]*>5</);
    expect(html).toContain('Page 1 of 5');
  });

  it('day pages: heading, times, sections, instruction status, footer on every page', () => {
    expect(html).toContain('Monday, 30 November 2026');
    expect(html).toContain('Logged at 17:42 · Last edited at 17:48');
    expect(html).toContain('Python, Jupyter, VS Code');
    expect(html).toContain('What for: Jupyter for the retraining runs');
    expect(html).toMatch(/>Lead<\/td><td[^>]*>Share the retrained[^<]*<\/td><td[^>]*>Open</);
    expect(html).toMatch(/>Prepare the demo<\/td><td[^>]*>Done</);
    expect(html.split(en.exportFile.footer).length - 1).toBe(5);
    expect(html).toContain('Page 5 of 5');
  });

  it('uses only en.json copy for its labels', () => {
    for (const key of ['did', 'software', 'instructions', 'colFrom', 'colInstruction', 'colStatus', 'contents', 'statEntries'] as const) {
      expect(html).toContain(en.exportFile[key]);
    }
  });

  it('escapes what the user wrote', () => {
    const evil = buildExportHtml([day('2026-11-25', '<script>alert(1)</script> & "q"', { software: ['<b>'] })], range);
    expect(evil).not.toContain('<script>');
    expect(evil).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;');
    expect(evil).toContain('&lt;b&gt;');
  });

  it('loads nothing from the network and has no scripts', () => {
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<script|<link|@import/i);
  });

  it('leaves out empty sections', () => {
    const bare = buildExportHtml([day('2026-11-25', 'Only text', { software: [] })], range);
    expect(bare).not.toContain(en.exportFile.software);
    expect(bare).not.toContain(en.exportFile.instructions);
  });
});

describe('dates and time zones', () => {
  it('ranges', () => {
    expect(formatRange('2026-11-25', '2026-11-30')).toBe('25 to 30 November 2026');
    expect(formatRange('2026-11-28', '2026-12-03')).toBe('28 November to 3 December 2026');
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('28 December 2026 to 3 January 2027');
    expect(formatRange('2026-11-25', '2026-11-25')).toBe('25 November 2026');
  });

  it('isoWithOffset writes the device clock with its offset, for the same instant', () => {
    const now = new Date('2026-12-04T13:30:00Z');
    const iso = isoWithOffset(now);
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(Date.parse(iso)).toBe(now.getTime());
  });

  it('offset labels: WIB, WITA, WIT, else UTC', () => {
    expect(offsetLabel('2026-12-04T20:30:00+07:00')).toBe('WIB');
    expect(offsetLabel('2026-12-04T20:30:00+08:00')).toBe('WITA');
    expect(offsetLabel('2026-12-04T20:30:00+09:00')).toBe('WIT');
    expect(offsetLabel('2026-12-04T20:30:00+05:30')).toBe('UTC+5:30');
    expect(offsetLabel('2026-12-04T20:30:00-04:00')).toBe('UTC-4');
    expect(offsetLabel('2026-12-04T20:30:00Z')).toBe('UTC');
    expect(offsetLabel('2026-12-04T20:30:00+00:00')).toBe('UTC');
  });
});
