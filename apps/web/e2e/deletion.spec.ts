// Milestone 6, delete all data (decision 63): every row for the account goes, this browser wipes itself at once,
// and another browser wipes itself on its next contact.
import { expect, test, type Page } from '@playwright/test';
import { approveNewBrowser, d1, dumpIndexedDb, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `delete-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Archived the old project notes';

const nothingLeft = async (page: Page) => {
  const stored = await dumpIndexedDb(page);
  for (const secret of ['seedWrap', 'vkSeal', 'ciphertext', DID]) expect(stored).not.toContain(secret);
};

test('delete all data; this browser and another one are wiped', async ({ browser }) => {
  const owner = await browser.newPage();
  await setUpAccount(owner, EMAIL, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);
  const other = await approveNewBrowser(browser, owner, EMAIL, PASSPHRASE);
  const accountId = d1<{ id: string }>(`select id from accounts where email_norm = '${EMAIL}'`)[0]?.id ?? '';
  expect(accountId).not.toBe('');

  await owner.getByRole('link', { name: s('settings.deleteAll') }).click();
  const submit = owner.getByRole('button', { name: exact('deleteData.confirmWeb') });
  await owner.getByLabel(s('common.passphrase')).fill('not the passphrase at all');
  await owner.getByLabel(s('deleteData.typeToConfirm')).fill('delete');
  await expect(submit).toBeDisabled();
  await owner.getByLabel(s('deleteData.typeToConfirm')).fill(s('deleteData.confirmWord'));
  await submit.click();
  await expect(owner.getByText(startOf('lock.web.wrongPassphrase'))).toBeVisible();
  await owner.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await submit.click();

  await expect(owner.getByRole('heading', { name: s('deleteData.doneTitle') })).toBeVisible({ timeout: 30_000 });
  await nothingLeft(owner);
  expect(d1<{ n: number }>(`select count(*) as n from items where account_id = '${accountId}'`)[0]?.n).toBe(0);
  expect(d1<{ n: number }>(`select count(*) as n from devices where account_id = '${accountId}' and status != 'removed'`)[0]?.n).toBe(0);
  expect(d1<{ email_norm: string | null; deleted: number }>(`select email_norm, deleted_at is not null as deleted from accounts where id = '${accountId}'`)[0]).toEqual({
    email_norm: null,
    deleted: 1,
  });
  await owner.getByRole('link', { name: s('deleteData.startOver') }).click();
  await expect(owner).toHaveURL(/\/setup$/);

  await other.reload();
  await other.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await other.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(other).toHaveURL(/\/setup$/, { timeout: 30_000 });
  await nothingLeft(other);
  await other.context().close();
  await owner.close();
});
