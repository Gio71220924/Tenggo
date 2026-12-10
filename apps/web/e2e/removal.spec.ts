// Milestone 6, remove a device (decisions 63, 67): without rotation, and with "someone else used it", which rotates
// the vault key and shows a new recovery key once. The removed browser wipes itself on its next contact.
import { expect, test, type Page } from '@playwright/test';
import { approveNewBrowser, expectWipedOnNextContact, d1, dumpIndexedDb, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `remove-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Closed the old vendor accounts';
const ACCOUNT = `(select id from accounts where email_norm = '${EMAIL}')`;

/** The removed browser still opens locally, then its first contact wipes it back to Setup. */
async function expectWiped(page: Page) {
  await expectWipedOnNextContact(page, PASSPHRASE);
  const stored = await dumpIndexedDb(page);
  for (const secret of ['seedWrap', 'vkSeal', 'ciphertext', DID]) expect(stored).not.toContain(secret);
}

/** Opens the Remove dialog for the one other active browser. */
async function openRemove(owner: Page) {
  await owner.getByRole('link', { name: s('tabs.settings') }).click();
  await owner.getByRole('link', { name: startOf('removeDevice.title') }).first().click({ timeout: 15_000 });
  return owner.getByRole('dialog');
}

test('remove a browser, then another with rotation', async ({ browser }) => {
  const owner = await browser.newPage();
  await setUpAccount(owner, EMAIL, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);

  const first = await approveNewBrowser(browser, owner, EMAIL, PASSPHRASE);
  let dialog = await openRemove(owner);
  await dialog.getByLabel(s('removeDevice.passphrasePrompt')).fill(PASSPHRASE);
  await dialog.getByRole('button', { name: exact('removeDevice.confirm') }).click();
  await expect(dialog.getByRole('status')).toContainText(s('removeDevice.doneBodyWeb'));
  await dialog.getByRole('button', { name: exact('common.done') }).click();
  expect(d1<{ vk_version: number }>(`select vk_version from accounts where id = ${ACCOUNT}`)[0]?.vk_version).toBe(1);
  await expectWiped(first);
  await first.context().close();

  const second = await approveNewBrowser(browser, owner, EMAIL, PASSPHRASE);
  dialog = await openRemove(owner);
  await dialog.getByLabel(s('removeDevice.someoneElseWeb')).check();
  await dialog.getByLabel(s('removeDevice.passphrasePrompt')).fill(PASSPHRASE);
  await dialog.getByRole('button', { name: exact('removeDevice.confirm') }).click();
  await expect(dialog.getByText(s('newRecoveryKey.doneTitle'))).toBeVisible({ timeout: 60_000 });
  await expect(dialog.locator('output')).toHaveText(/\S{4,}/);
  await expect(dialog.getByText(s('removeDevice.changeNowWeb'))).toBeVisible();
  await expect(dialog.getByRole('link', { name: s('removeDevice.changePassphrase') })).toBeVisible();
  await dialog.getByLabel(s('newRecoveryKey.savedCheckWeb')).check();
  await dialog.getByRole('button', { name: exact('common.done') }).click();
  expect(d1<{ vk_version: number }>(`select vk_version from accounts where id = ${ACCOUNT}`)[0]?.vk_version).toBe(2);
  await expectWiped(second);
  await second.context().close();

  // The owner reads everything under the new key.
  await owner.getByRole('link', { name: s('tabs.history') }).click();
  await expect(owner.locator('article').getByText(DID)).toBeVisible({ timeout: 30_000 });
  await owner.close();
});
