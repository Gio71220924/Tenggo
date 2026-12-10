// Phase 08 polish (decisions 77 to 79): "Added by you" in Add app, "Saved {date}" for the recovery key, and Switch
// on Unlock, which signs this browser in to another account only after that account approves it.
import { expect, test } from '@playwright/test';
import { compareKeyCheck, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const PASSPHRASE = 'orange river quiet lamp';

test('Add app marks the apps just added, and Settings shows when the recovery key was saved', async ({ page }) => {
  await setUpAccount(page, `polish-${Date.now()}@example.com`, PASSPHRASE);
  await page.getByRole('link', { name: new RegExp(s('entry.addApp')) }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Figma');
  await dialog.getByRole('button', { name: startOf('addApp.addWeb') }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Figma' })).toContainText(s('addApp.addedByYou'));
  await dialog.getByRole('button', { name: exact('common.done') }).click();

  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await expect(page.getByRole('link', { name: new RegExp(s('settings.recoveryKey')) })).toContainText(new RegExp(s('settings.savedOn').split('{')[0] ?? ''));
});

test('Switch signs this browser in to another account after approval, leaving the first one behind', async ({ browser }) => {
  const first = `switch-a-${Date.now()}@example.com`;
  const second = `switch-b-${Date.now()}@example.com`;
  const page = await browser.newPage();
  await setUpAccount(page, first, PASSPHRASE);
  await page.getByLabel(s('entry.didWeb')).fill('Wrote the first account entry');
  await expect(page.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);
  const owner = await (await browser.newContext()).newPage();
  await setUpAccount(owner, second, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill('Wrote the second account entry');
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);

  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await page.getByRole('button', { name: exact('lock.web.switch') }).click();
  await page.getByLabel(s('common.email')).fill(second);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(page).toHaveURL(/\/approve$/, { timeout: 30_000 });

  await owner.getByRole('link', { name: s('tabs.settings') }).click();
  await owner.getByRole('link', { name: new RegExp(s('approveDevice.bannerBrowser')) }).click({ timeout: 15_000 });
  const dialog = owner.getByRole('dialog');
  await dialog.getByLabel(s('approveDevice.web.confirmPassphrase')).fill(PASSPHRASE);
  await dialog.getByRole('button', { name: exact('approveDevice.web.approve') }).click();
  await compareKeyCheck(dialog, page);
  await dialog.getByRole('button', { name: exact('common.done') }).click();

  await page.getByRole('button', { name: exact('webApprove.open') }).click({ timeout: 15_000 });
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue('Wrote the second account entry', { timeout: 30_000 });
  await page.getByRole('link', { name: s('tabs.history') }).click();
  await expect(page.locator('article')).toHaveCount(1);
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await expect(page.getByText(second)).toBeVisible();
  await expect(page.getByText(first)).toHaveCount(0);

  await owner.context().close();
  await page.close();
});
