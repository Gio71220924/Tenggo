// Milestone 6, change passphrase (decisions 36, 63, 65): the new passphrase unlocks this browser and the old one
// doesn't; another browser is removed, wipes itself on its next contact, and signs in again with one approval.
import { expect, test } from '@playwright/test';
import { approveNewBrowser, dumpIndexedDb, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `passphrase-${Date.now()}@example.com`;
const DID = 'Rotated the shared drive passwords';
const P1 = 'orange river quiet lamp';
const P2 = 'silver harbor calm morning';

test('change passphrase; another browser wipes itself and asks for one approval', async ({ browser }) => {
  const owner = await browser.newPage();
  await setUpAccount(owner, EMAIL, P1);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);
  const other = await approveNewBrowser(browser, owner, EMAIL, P1);
  await expect(other.getByLabel(s('entry.didWeb'))).toHaveValue(DID, { timeout: 30_000 });

  await owner.getByRole('link', { name: s('settings.changePassphrase') }).click();
  const current = owner.getByLabel(s('common.currentPassphrase'));
  await current.fill('not the passphrase at all');
  await owner.getByLabel(s('common.newPassphrase'), { exact: true }).fill(P2);
  await owner.getByLabel(s('common.confirmNewPassphrase')).fill(P2);
  await owner.getByRole('button', { name: exact('changePassphrase.submit') }).click();
  await expect(owner.getByText(startOf('lock.web.wrongPassphrase'))).toBeVisible();
  await current.fill(P1);
  await owner.getByRole('button', { name: exact('changePassphrase.submit') }).click();
  await expect(owner.getByText(s('changePassphrase.doneTitle'))).toBeVisible({ timeout: 30_000 });

  await owner.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await owner.getByLabel(s('common.passphrase')).fill(P1);
  await owner.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(owner.getByText(startOf('lock.web.wrongPassphrase'))).toBeVisible();
  await owner.getByLabel(s('common.passphrase')).fill(P2);
  await owner.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(owner.getByLabel(s('entry.didWeb'))).toHaveValue(DID);

  // The other browser still opens locally with its old wrap, then its first contact wipes it.
  await other.reload();
  await other.getByLabel(s('common.passphrase')).fill(P1);
  await other.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(other).toHaveURL(/\/setup$/, { timeout: 30_000 });
  const stored = await dumpIndexedDb(other);
  for (const secret of ['seedWrap', 'vkSeal', 'ciphertext', DID]) expect(stored).not.toContain(secret);

  await other.goto('/unlock');
  await other.getByLabel(s('common.email')).fill(EMAIL);
  await other.getByLabel(s('common.passphrase')).fill(P2);
  await other.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(other).toHaveURL(/\/approve$/, { timeout: 30_000 });
  await other.context().close();
  await owner.close();
});
