// Playwright helpers: UI copy from en.json, the local D1 through wrangler, and IndexedDB as raw text.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';

const apiDir = fileURLToPath(new URL('../../api/', import.meta.url));
const en: unknown = JSON.parse(readFileSync(new URL('../../../docs/strings/en.json', import.meta.url), 'utf8'));

/** The en.json string at `key`. */
export function s(key: string): string {
  const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], en);
  if (typeof value !== 'string') throw new Error(`No string ${key}`);
  return value;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches the start of a string with placeholders, up to its first `{`. */
export const startOf = (key: string) => new RegExp(`^${escape(s(key).split('{')[0] ?? '')}`);

export const exact = (key: string) => new RegExp(`^${escape(s(key))}$`);

/** Rows from the run's local D1 (apps/api/scripts/e2e-serve.mjs). */
export function d1<T>(sql: string): T[] {
  const out = execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'tenggo', '--local', '--persist-to', '.wrangler/e2e', '--json', '--command', sql], {
    cwd: apiDir,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
  return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? [];
}

/**
 * Every test signs up and signs in from this machine, past the per-network limits a real network has: 5 successful
 * sign-ins an hour (decision 91) and 20 code emails an hour. Only the local e2e database is touched.
 */
export const resetLimits = () => d1(`delete from auth_attempts where key like 'login-ok:%' or key like 'code:%'`);

export const apiLog = () => readFileSync(`${apiDir}.wrangler/e2e/api.log`, 'utf8');

/** Every IndexedDB record of the page's origin as text; byte arrays become Latin-1 so stray plaintext shows up. */
export const dumpIndexedDb = (page: Page) =>
  page.evaluate(async () => {
    const asText = (_k: string, v: unknown) =>
      v instanceof Uint8Array ? String.fromCharCode(...v) : v instanceof ArrayBuffer ? String.fromCharCode(...new Uint8Array(v)) : v;
    const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));
    const out: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await req(indexedDB.open(name));
      for (const store of Array.from(db.objectStoreNames)) out.push(JSON.stringify(await req(db.transaction(store).objectStore(store).getAll()), asText));
      db.close();
    }
    return out.join('\n');
  });

export const outboxSize = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('tenggo');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const count = open.result.transaction('outbox').objectStore('outbox').count();
          count.onsuccess = () => {
            open.result.close();
            resolve(count.result);
          };
        };
      }),
  );

/** Runs Setup for a new account against the local API, reading the code from the test outbox. Ends on Today; returns the recovery key. */
export async function setUpAccount(page: Page, email: string, passphrase: string): Promise<string> {
  const visible = (key: string) => page.getByRole('button', { name: exact(key) }).filter({ visible: true });
  const body = () => d1<{ body: string }>(`select body from dev_outbox where to_addr = '${email}' order by id desc limit 1`)[0]?.body ?? '';
  resetLimits();
  await page.goto('/');
  await page.getByLabel(s('common.email')).fill(email);
  await page.getByLabel(s('common.passphrase'), { exact: true }).fill(passphrase);
  await page.getByLabel(s('common.confirmPassphrase')).fill(passphrase);
  await visible('common.continue').click();
  await expect.poll(body, { timeout: 30_000 }).toMatch(/\d{6}/);
  await page.getByLabel(s('setup.verifyEmail.codeLabel')).fill(/\d{6}/.exec(body())?.[0] ?? '');
  await visible('setup.verifyEmail.verify').click();
  await expect(page.locator('output')).toHaveText(/\S{4,}/, { timeout: 60_000 });
  const recoveryKey = (await page.locator('output').textContent()) ?? '';
  await page.getByLabel(s('setup.recoveryKey.web.savedCheck')).check();
  await visible('common.continue').click();
  await page.getByRole('button', { name: exact('setup.passkey.skip') }).or(page.getByRole('button', { name: exact('setup.passkey.open') })).click();
  await expect(page).toHaveURL(/\/today$/);
  return recoveryKey;
}

/**
 * Milestone 5 in one call: a fresh browser signs in, the owner (unlocked, any screen) approves it from Settings, and
 * the new browser opens Today. Returns the new browser's page.
 */
export async function approveNewBrowser(browser: Browser, owner: Page, email: string, passphrase: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  resetLimits();
  await page.goto('/unlock');
  await page.getByLabel(s('common.email')).fill(email);
  await page.getByLabel(s('common.passphrase')).fill(passphrase);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(page).toHaveURL(/\/approve$/, { timeout: 30_000 });
  await owner.getByRole('link', { name: s('tabs.settings') }).click();
  await owner.getByRole('link', { name: new RegExp(s('approveDevice.bannerBrowser')) }).last().click({ timeout: 15_000 });
  const dialog = owner.getByRole('dialog');
  await dialog.getByLabel(s('approveDevice.web.confirmPassphrase')).fill(passphrase);
  await dialog.getByRole('button', { name: exact('approveDevice.web.approve') }).click();
  await compareKeyCheck(dialog, page);
  await dialog.getByRole('button', { name: exact('common.done') }).click();
  await page.getByRole('button', { name: exact('webApprove.open') }).click({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/today$/);
  return page;
}

/** Decision 87: the approver's dialog and the new browser show the same key check; the owner confirms it. */
export async function compareKeyCheck(dialog: Locator, page: Page) {
  const shown = (await dialog.getByTestId('key-check').textContent({ timeout: 15_000 })) ?? '';
  expect(shown).toMatch(/^\d{3} \d{3}$/);
  await expect(page.getByTestId('key-check')).toHaveText(shown, { timeout: 15_000 });
  await page.getByRole('button', { name: exact('webApprove.keyCheckMatches') }).click();
}

/**
 * A browser whose device was removed (or whose account was deleted) wipes itself on its next contact with the API.
 * That contact may already have happened (the app pulls every 30 s while visible), or it happens after an unlock.
 * Either way this ends on Setup.
 */
export async function expectWipedOnNextContact(page: Page, passphrase: string) {
  await page.reload();
  await expect(page).toHaveURL(/\/(unlock|setup)$/);
  if (page.url().endsWith('/unlock')) {
    await page.getByLabel(s('common.passphrase'), { exact: true }).fill(passphrase);
    await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  }
  await expect(page).toHaveURL(/\/setup$/, { timeout: 30_000 });
}
