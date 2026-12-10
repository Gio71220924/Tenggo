// Phase 10, the device roster (decisions 95, 96, 98): a new browser adopts the roster that adds it, a device the
// server adds itself gets no key and is marked in Settings, and an account from before the roster gets one.
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { approveNewBrowser, d1, exact, s, setUpAccount } from './helpers';

const PASSPHRASE = 'orange river quiet lamp';
const account = (email: string) => `(select id from accounts where email_norm = '${email}')`;
const serverRoster = (email: string) => d1<{ roster: string | null; roster_version: number }>(`select roster, roster_version from accounts where id = ${account(email)}`)[0];

/** This browser's verified roster version from IndexedDB, or 0. */
const localVersion = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('tenggo');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('meta').objectStore('meta').get('roster');
          get.onsuccess = () => {
            open.result.close();
            resolve((get.result?.value as { version?: number } | undefined)?.version ?? 0);
          };
        };
      }),
  );

/** Drops meta records from this browser's IndexedDB. */
const dropMeta = (page: Page, keys: string[]) =>
  page.evaluate(
    (names) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('tenggo');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite');
          for (const name of names) tx.objectStore('meta').delete(name);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    keys,
  );

const relock = async (page: Page) => {
  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
};

const addPhantom = (email: string) => {
  const phantom = randomUUID();
  const key = () => randomBytes(32).toString('base64url');
  d1(
    `insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, vk_seal, vk_version, created_at)
     values ('${phantom}', ${account(email)}, 'Phantom on Linux', 'web', '${key()}', '${key()}', 'active', 'x', 1, 0)`,
  );
  return phantom;
};

test('a new browser adopts the roster that adds it; the server holds exactly the trusted devices', async ({ browser }) => {
  const email = `roster-${Date.now()}@example.com`;
  const owner = await browser.newPage();
  await setUpAccount(owner, email, PASSPHRASE);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  const other = await approveNewBrowser(browser, owner, email, PASSPHRASE);
  expect(serverRoster(email)?.roster_version).toBe(2);
  const listed = JSON.parse(serverRoster(email)?.roster ?? '{}') as { devices: { id: string }[] };
  const active = d1<{ id: string }>(`select id from devices where account_id = ${account(email)} and status = 'active' order by id`).map((d) => d.id);
  expect(listed.devices.map((d) => d.id).sort()).toEqual(active);
  // Adopted means checked: the new browser keeps a roster only after its MAC verified under the vault key.
  await expect.poll(() => localVersion(other), { timeout: 30_000 }).toBe(2);
  await other.context().close();
  await owner.close();
});

test('a device the server adds itself is marked, and a rotation refuses to include it', async ({ page }) => {
  const email = `phantom-${Date.now()}@example.com`;
  await setUpAccount(page, email, PASSPHRASE);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  const phantom = addPhantom(email);

  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await page.reload();
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await expect(page.getByText(s('settings.notVerified'))).toBeVisible({ timeout: 30_000 });

  await page.getByRole('link', { name: s('settings.recoveryKey') }).click();
  await page.getByRole('link', { name: s('recoveryKey.createNew') }).click();
  await page.getByLabel(s('newRecoveryKey.passphrasePrompt')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('newRecoveryKey.create') }).click();
  await expect(page.getByText(s('common.requestFailed'))).toBeVisible({ timeout: 60_000 });
  expect(d1<{ vk_version: number }>(`select vk_version from accounts where id = ${account(email)}`)[0]?.vk_version).toBe(1);
  expect(d1<{ vk_seal: string }>(`select vk_seal from devices where id = '${phantom}'`)[0]?.vk_seal).toBe('x');
});

test('a browser from before the roster takes the active list from the server once (decision 96)', async ({ page }) => {
  const email = `tofu-${Date.now()}@example.com`;
  await setUpAccount(page, email, PASSPHRASE);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  d1(`update accounts set roster = null, roster_version = 0 where id = ${account(email)}`);
  const phantom = addPhantom(email);
  await dropMeta(page, ['roster', 'rosterBorn']);
  await relock(page);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => localVersion(page), { timeout: 30_000 }).toBe(1);
  // Trust on first use: what the server listed then is in (here, the phantom too).
  expect(serverRoster(email)?.roster).toContain(phantom);
});

test('a browser that joined since the roster lists only itself when the server hides it', async ({ page }) => {
  const email = `hidden-${Date.now()}@example.com`;
  await setUpAccount(page, email, PASSPHRASE);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  d1(`update accounts set roster = null, roster_version = 0 where id = ${account(email)}`);
  const phantom = addPhantom(email);
  await dropMeta(page, ['roster']);
  await relock(page);
  await expect.poll(() => serverRoster(email)?.roster_version, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => localVersion(page), { timeout: 30_000 }).toBe(1);
  expect(serverRoster(email)?.roster).not.toContain(phantom);
});
