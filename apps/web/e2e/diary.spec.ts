// Milestone 3 in one browser: setup, write, lock, unlock, edit (offline, then resync), delete with undo,
// export JSON. Along the way: IndexedDB holds no plaintext, and the API log holds none of the sample text.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { apiLog, d1, dumpIndexedDb, exact, outboxSize, s, startOf } from './helpers';

const EMAIL = `e2e-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Reconciled the Q4 vendor ledger';
const EDITED = 'Reconciled the Q4 vendor ledger and fixed the rounding';
const INSTRUCTION = 'Send the summary to finance by Friday';
let code = '';
/** Other specs share the D1, so every count is scoped to this account. */
const MINE = `account_id = (select id from accounts where email_norm = '${EMAIL}')`;

test.describe.configure({ mode: 'serial' });

let page: Page;
const cspViolations: string[] = [];
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) cspViolations.push(m.text());
  });
});
test.afterAll(async () => {
  await page.close();
});

const visible = (name: RegExp) => page.getByRole('button', { name }).filter({ visible: true });
const synced = () => expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);
const latestBody = () => d1<{ body: string }>(`select body from dev_outbox where to_addr = '${EMAIL}' order by id desc limit 1`)[0]?.body ?? '';

test('setup in four steps', async () => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel(s('common.email')).fill(EMAIL);
  await page.getByLabel(s('common.passphrase'), { exact: true }).fill(PASSPHRASE);
  await page.getByLabel(s('common.confirmPassphrase')).fill(PASSPHRASE);
  await visible(exact('common.continue')).click();

  await expect.poll(latestBody, { timeout: 30_000 }).toMatch(/\d{6}/);
  code = /\d{6}/.exec(latestBody())?.[0] ?? '';
  await page.getByLabel(s('setup.verifyEmail.codeLabel')).fill(code);
  await visible(exact('setup.verifyEmail.verify')).click();

  await expect(page.locator('output')).toHaveText(/\S{4,}/, { timeout: 60_000 });
  await page.getByLabel(s('setup.recoveryKey.web.savedCheck')).check();
  await visible(exact('common.continue')).click();
  await page
    .getByRole('button', { name: exact('setup.passkey.skip') })
    .or(page.getByRole('button', { name: exact('setup.passkey.open') }))
    .click();
  await expect(page).toHaveURL(/\/today$/);
});

test('write an entry; IndexedDB holds only ciphertext', async () => {
  await page.getByLabel(s('entry.didWeb')).fill(DID);
  await page.getByRole('textbox', { name: s('entry.instructionsWeb') }).fill(INSTRUCTION);
  await expect(page.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await synced();

  const stored = await dumpIndexedDb(page);
  expect(stored).toContain('ciphertext');
  for (const secret of [DID, INSTRUCTION, PASSPHRASE]) expect(stored).not.toContain(secret);
  expect(d1<{ n: number }>(`select count(*) as n from items where ${MINE} and kind = 'entry' and deleted = 0`)[0]?.n).toBe(1);
});

test('lock, then unlock with the passphrase', async () => {
  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await expect(page).toHaveURL(/\/unlock$/);
  await expect(page.getByText(DID)).toHaveCount(0);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await visible(exact('lock.web.unlock')).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(DID);
});

test('edit offline, then resync on reconnect', async () => {
  await page.context().setOffline(true);
  await page.getByLabel(s('entry.didWeb')).fill(EDITED);
  // Autosave queues the edit a moment after typing stops; the push then fails offline and it stays queued.
  await expect.poll(() => outboxSize(page)).toBeGreaterThan(0);
  await expect(page.getByText(s('common.offlineSyncLater'))).toBeVisible();
  await page.waitForTimeout(3_000);
  expect(await outboxSize(page)).toBeGreaterThan(0);
  expect(d1<{ version: number }>(`select version from items where ${MINE} and kind = 'entry'`)[0]?.version).toBe(1);

  await page.context().setOffline(false);
  await synced();
  expect(d1<{ version: number }>(`select version from items where ${MINE} and kind = 'entry'`)[0]?.version).toBe(2);
});

test('history shows the entry; delete it and undo', async () => {
  await page.getByRole('link', { name: s('tabs.history') }).click();
  await expect(page.getByRole('heading', { name: s('history.title') })).toBeVisible();
  await expect(page.locator('article').getByText(EDITED)).toBeVisible();

  await page.getByRole('button', { name: s('common.edit'), exact: true }).click();
  await expect(page).toHaveURL(/\/today\?date=\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(EDITED);
  await page.getByRole('link', { name: s('tabs.history') }).click();

  await page.locator('article').getByRole('button', { name: s('entry.deleteEntry') }).click();
  await page.getByRole('dialog').getByRole('button', { name: s('deleteEntry.confirm') }).click();
  await expect(page.getByText(startOf('deleteEntry.toast'))).toBeVisible();
  await page.getByRole('button', { name: s('common.undo') }).click();
  await expect(page.locator('article').getByText(EDITED)).toBeVisible();
  await page.waitForTimeout(7_000);
  await synced();
  expect(d1<{ n: number }>(`select count(*) as n from items where ${MINE} and kind = 'entry' and deleted = 0`)[0]?.n).toBe(1);
});

test('export JSON', async () => {
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await page.getByRole('link', { name: s('settings.exportAll') }).click();
  await page.getByRole('button', { name: exact('export.formatJson') }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: s('export.exportAs').replace('{format}', s('export.formatJson')) }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^tenggo-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.json$/);
  const json = JSON.parse(readFileSync(await file.path(), 'utf8')) as { format: string; entries: { did: string; instructions: Record<string, unknown>[] }[] };
  expect(json.format).toBe('tenggo-export');
  expect(json.entries.map((e) => e.did)).toEqual([EDITED]);
  expect(json.entries[0]?.instructions).toEqual([{ from: null, text: INSTRUCTION, done: false }]);
});

test('delete for good after the undo window', async () => {
  await page.getByRole('link', { name: s('tabs.history') }).click();
  await page.locator('article').getByRole('button', { name: s('entry.deleteEntry') }).click();
  await page.getByRole('dialog').getByRole('button', { name: s('deleteEntry.confirm') }).click();
  await expect(page.getByRole('heading', { name: s('history.emptyTitle') })).toBeVisible();
  await page.waitForTimeout(7_000);
  await synced();
  expect(d1<{ deleted: number }>(`select deleted from items where ${MINE} and kind = 'entry'`)[0]?.deleted).toBe(1);
});

test('strict CSP and SRI on every script', async () => {
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).not.toContain('unsafe-inline');
  const scripts = await page.locator('script').evaluateAll((els) => els.map((e) => ({ src: e.getAttribute('src'), integrity: e.getAttribute('integrity') })));
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) {
    expect(script.src).toBeTruthy();
    expect(script.integrity).toMatch(/^sha384-/);
  }
  expect(cspViolations).toEqual([]);
});

test('the API log holds no entry text, passphrase or code', () => {
  const log = apiLog();
  expect(log).toContain('/v1/items');
  for (const secret of [DID, EDITED, INSTRUCTION, PASSPHRASE, code]) expect(log).not.toContain(secret);
});
