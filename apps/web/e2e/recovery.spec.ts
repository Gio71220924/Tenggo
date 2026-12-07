// Milestone 6, recovery on the web: with the recovery key and a new passphrase, on a new browser and on a locked
// one. The old key stops working, a new key is shown once, and the diary opens with every entry.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { d1, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `recover-${Date.now()}@example.com`;
const DID = 'Reviewed the recovery checklist';
const P1 = 'orange river quiet lamp';
const P2 = 'silver harbor calm morning';
const P3 = 'green valley slow sunrise';

test.describe.configure({ mode: 'serial' });

let owner: Page;
let key1 = '';
let key2 = '';

/** Fills /recover; `email` only on a browser with no device. */
async function recoverWith(page: Page, key: string, passphrase: string, email?: string) {
  await expect(page).toHaveURL(/\/recover$/);
  // The URL changes before the route commits; fill only once the Recover form is on screen.
  await expect(page.getByRole('heading', { name: s('recovery.title'), level: 1 })).toBeVisible();
  if (email) await page.getByLabel(s('common.email')).fill(email);
  await page.getByLabel(s('recovery.keyLabel')).fill(key);
  await page.getByLabel(s('common.newPassphrase'), { exact: true }).fill(passphrase);
  await page.getByLabel(s('common.confirmNewPassphrase')).fill(passphrase);
  await page.getByRole('button', { name: exact('recovery.submit') }).click();
}

/** The done stage: the new key once, Open only after the saved check, then the diary with the entry. */
async function takeNewKey(page: Page) {
  await expect(page.getByRole('heading', { name: s('recovery.doneTitle') })).toBeVisible({ timeout: 30_000 });
  const key = (await page.locator('output').textContent()) ?? '';
  expect(key).toMatch(/\S{4,}/);
  await expect(page.getByRole('button', { name: exact('recovery.open') })).toBeDisabled();
  await page.getByLabel(s('recovery.savedCheckWeb')).check();
  await page.getByRole('button', { name: exact('recovery.open') }).click();
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(DID, { timeout: 30_000 });
  return key;
}

const freshPage = async (browser: Browser) => (await browser.newContext()).newPage();

test.beforeAll(async ({ browser }) => {
  owner = await browser.newPage();
  key1 = await setUpAccount(owner, EMAIL, P1);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);
});
test.afterAll(async () => {
  await owner.close();
});

test('a new browser recovers with the recovery key; the old key stops working', async ({ browser }) => {
  const page = await freshPage(browser);
  await page.goto('/');
  await page.getByRole('link', { name: s('setup.web.unlockInstead') }).click();
  await page.getByRole('link', { name: s('lock.web.useRecoveryKey') }).click();
  await recoverWith(page, key1, P2, EMAIL);
  key2 = await takeNewKey(page);
  expect(key2).not.toBe(key1);
  await page.context().close();

  const again = await freshPage(browser);
  await again.goto('/recover');
  await recoverWith(again, key1, P3, EMAIL);
  await expect(again.getByText(s('recovery.wrongWeb'))).toBeVisible();
  await again.context().close();
});

test('a locked browser recovers; its old device row is removed and the new passphrase unlocks it', async () => {
  const oldDevice = d1<{ id: string }>(
    `select d.id from devices d join accounts a on a.id = d.account_id where a.email_norm = '${EMAIL}' and d.status = 'active' order by d.created_at limit 1`,
  )[0]?.id;
  await owner.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await owner.getByRole('link', { name: s('lock.web.useRecoveryKey') }).click();
  await recoverWith(owner, key2, P3);
  await takeNewKey(owner);
  expect(d1<{ status: string }>(`select status from devices where id = '${oldDevice}'`)[0]?.status).toBe('removed');

  await owner.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await owner.getByLabel(s('common.passphrase')).fill(P1);
  await owner.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(owner.getByText(startOf('lock.web.wrongPassphrase'))).toBeVisible();
  await owner.getByLabel(s('common.passphrase')).fill(P3);
  await owner.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(owner.getByLabel(s('entry.didWeb'))).toHaveValue(DID);
});
