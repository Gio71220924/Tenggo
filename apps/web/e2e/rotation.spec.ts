// Milestone 6, recovery key and vault rotation (decisions 60 to 62, 67): reveal the key, create a new one, and a
// browser that was offline during the rotation picks up the new key, keeps its queued change, and reads everything.
import { expect, test } from '@playwright/test';
import { approveNewBrowser, d1, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `rotate-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Drafted the vendor rotation memo';
const OFFLINE_DID = 'Drafted the vendor rotation memo, edited offline';
const ACCOUNT = `(select id from accounts where email_norm = '${EMAIL}')`;

test('reveal, create a new key, and an offline browser follows the rotation', async ({ browser }) => {
  const owner = await browser.newPage();
  const key1 = await setUpAccount(owner, EMAIL, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);
  const other = await approveNewBrowser(browser, owner, EMAIL, PASSPHRASE);
  await expect(other.getByLabel(s('entry.didWeb'))).toHaveValue(DID, { timeout: 30_000 });

  // The setup browser reveals its copy once the server confirms it.
  await owner.getByRole('link', { name: s('settings.recoveryKey') }).click();
  await owner.getByLabel(s('recoveryKey.showWebPrompt')).fill(PASSPHRASE);
  await owner.getByRole('button', { name: exact('recoveryKey.showWeb') }).click();
  await expect(owner.locator('output')).toHaveText(key1, { timeout: 30_000 });

  // The other browser goes offline and queues a change under the old key.
  await other.context().setOffline(true);
  await other.getByLabel(s('entry.didWeb')).fill(OFFLINE_DID);
  await expect.poll(() => outboxSize(other)).toBeGreaterThan(0);

  await owner.getByRole('link', { name: s('recoveryKey.createNew') }).click();
  await owner.getByLabel(s('newRecoveryKey.passphrasePrompt')).fill(PASSPHRASE);
  await owner.getByRole('button', { name: exact('newRecoveryKey.create') }).click();
  await expect(owner.getByText(s('newRecoveryKey.doneTitle'))).toBeVisible({ timeout: 60_000 });
  const key2 = (await owner.locator('output').textContent()) ?? '';
  expect(key2).toMatch(/\S{4,}/);
  expect(key2).not.toBe(key1);
  await owner.getByLabel(s('newRecoveryKey.savedCheckWeb')).check();
  await owner.getByRole('button', { name: exact('common.done') }).click();
  expect(d1<{ vk_version: number }>(`select vk_version from accounts where id = ${ACCOUNT}`)[0]?.vk_version).toBe(2);
  expect(d1<{ n: number }>(`select count(*) as n from items where account_id = ${ACCOUNT} and deleted = 0 and vk_version != 2`)[0]?.n).toBe(0);

  // Back online: the other browser fetches its new seal, re-encrypts its queued change and pushes it.
  await other.context().setOffline(false);
  await expect.poll(() => outboxSize(other), { timeout: 30_000 }).toBe(0);
  await other.reload();
  await other.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await other.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(other.getByLabel(s('entry.didWeb'))).toHaveValue(OFFLINE_DID, { timeout: 30_000 });
  expect(d1<{ vk_version: number }>(`select vk_version from items where account_id = ${ACCOUNT} and kind = 'entry'`)[0]?.vk_version).toBe(2);

  // The rotating browser reads the change too, and its copy is the new key.
  await owner.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await owner.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await owner.getByRole('button', { name: exact('lock.web.unlock') }).click();
  // Today keeps the copy it opened with; History shows what the sync brought in.
  await owner.getByRole('link', { name: s('tabs.history') }).click();
  await expect(owner.locator('article').getByText(OFFLINE_DID)).toBeVisible({ timeout: 30_000 });
  await owner.getByRole('link', { name: s('tabs.settings') }).click();
  await owner.getByRole('link', { name: s('settings.recoveryKey') }).click();
  await owner.getByLabel(s('recoveryKey.showWebPrompt')).fill(PASSPHRASE);
  await owner.getByRole('button', { name: exact('recoveryKey.showWeb') }).click();
  await expect(owner.locator('output')).toHaveText(key2, { timeout: 30_000 });

  // The old key no longer recovers anything.
  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto('/recover');
  await fresh.getByLabel(s('common.email')).fill(EMAIL);
  await fresh.getByLabel(s('recovery.keyLabel')).fill(key1);
  await fresh.getByLabel(s('common.newPassphrase'), { exact: true }).fill('green valley slow sunrise');
  await fresh.getByLabel(s('common.confirmNewPassphrase')).fill('green valley slow sunrise');
  await fresh.getByRole('button', { name: exact('recovery.submit') }).click();
  await expect(fresh.getByText(s('recovery.wrongWeb'))).toBeVisible();

  await fresh.context().close();
  await other.context().close();
  await owner.close();
});

test('a vault key that skips a version is not adopted', async ({ page }) => {
  const email = `skip-${Date.now()}@example.com`;
  const account = `(select id from accounts where email_norm = '${email}')`;
  const warnings: string[] = [];
  page.on('console', (m) => warnings.push(m.text()));
  await setUpAccount(page, email, PASSPHRASE);
  await page.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(page.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);

  // Decision 88: a server claims version 3 while this browser holds version 1.
  d1(`update accounts set vk_version = 3 where id = ${account}`);
  d1(`update devices set vk_version = 3 where account_id = ${account}`);
  await page.getByLabel(s('entry.didWeb')).fill(OFFLINE_DID);
  await expect.poll(() => warnings.includes('Ignored a vault key that skips a version'), { timeout: 30_000 }).toBe(true);
  expect(await outboxSize(page)).toBeGreaterThan(0);
});
