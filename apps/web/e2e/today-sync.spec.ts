// Decision 75: an open Today follows changes made on another browser, and a later edit there keeps them instead of
// overwriting them.
import { expect, test, type Page } from '@playwright/test';
import { approveNewBrowser, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `today-sync-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Drafted the release notes';
const OTHER_DID = 'Drafted the release notes and the changelog';
const INSTRUCTION = 'Send the notes to the team by Thursday';
const FINAL_DID = 'Drafted the release notes, the changelog and the FAQ';

/** What the app does when the tab comes back into view: pull now instead of waiting for the 30-second timer. */
const pullNow = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const synced = (page: Page) => expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);

test('Today follows another browser and keeps its changes', async ({ browser }) => {
  const owner = await browser.newPage();
  await setUpAccount(owner, EMAIL, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await synced(owner);
  const other = await approveNewBrowser(browser, owner, EMAIL, PASSPHRASE);
  await expect(other.getByLabel(s('entry.didWeb'))).toHaveValue(DID, { timeout: 30_000 });

  // The owner sits on Today without typing; the other browser changes the entry and adds an instruction.
  await owner.getByRole('link', { name: s('tabs.today') }).click();
  await other.getByLabel(s('entry.didWeb')).fill(OTHER_DID);
  await other.getByRole('textbox', { name: s('entry.instructionsWeb') }).fill(INSTRUCTION);
  await expect(other.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await synced(other);

  await pullNow(owner);
  await expect(owner.getByLabel(s('entry.didWeb'))).toHaveValue(OTHER_DID, { timeout: 30_000 });
  await expect(owner.getByRole('textbox', { name: s('entry.instructionsWeb') }).first()).toHaveValue(INSTRUCTION);

  // The owner's next edit builds on what it now shows: the instruction from the other browser survives.
  await owner.getByLabel(s('entry.didWeb')).fill(FINAL_DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await synced(owner);
  await pullNow(other);
  await expect(other.getByLabel(s('entry.didWeb'))).toHaveValue(FINAL_DID, { timeout: 30_000 });
  await expect(other.getByRole('textbox', { name: s('entry.instructionsWeb') }).first()).toHaveValue(INSTRUCTION);

  await other.context().close();
  await owner.close();
});
