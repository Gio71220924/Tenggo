// Milestone 5, browser to browser: a new browser signs in and waits; the setup browser approves it from Settings
// with the passphrase after comparing the code. Also: deny, a wrong passphrase, a swapped public key, expiry, and
// offline buttons. A waiting browser stores nothing until it is approved (decision 56).
import { expect, test, type Browser, type Page } from '@playwright/test';
// Straight to the crypto modules: the package index also loads the export builder, which Node can't run here.
import { base64UrlNoPad, fromBase64Url } from '../../../packages/core/src/bytes';
import { sealVaultKey } from '../../../packages/core/src/crypto';
import { loadSodium } from '../../../packages/core/src/sodium';
import { compareKeyCheck, dumpIndexedDb, exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const EMAIL = `approve-${Date.now()}@example.com`;
const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Mapped the vendor approval flow';

test.describe.configure({ mode: 'serial' });

let owner: Page;
test.beforeAll(async ({ browser }) => {
  owner = await browser.newPage();
  await setUpAccount(owner, EMAIL, PASSPHRASE);
  await owner.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(owner.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(owner), { timeout: 30_000 }).toBe(0);
  await owner.getByRole('link', { name: s('tabs.settings') }).click();
});
test.afterAll(async () => {
  await owner.close();
});

/** A fresh browser that signs in from Setup's "Unlock instead" and lands on /approve. Returns its page and code. */
async function newBrowser(browser: Browser) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByRole('link', { name: s('setup.web.unlockInstead') }).click();
  await expect(page).toHaveURL(/\/unlock$/);
  // The URL changes before the route commits; Setup has an email field too, so wait for Unlock's own link.
  await expect(page.getByRole('link', { name: s('lock.web.setUp') })).toBeVisible();
  await page.getByLabel(s('common.email')).fill(EMAIL);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(page).toHaveURL(/\/approve$/, { timeout: 30_000 });
  const code = (await page.getByTestId('approval-code').textContent()) ?? '';
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  return { page, code };
}

/** The owner opens the newest waiting request from the Settings banner (the list refreshes every 5 s). */
async function review() {
  await owner.getByRole('link', { name: new RegExp(s('approveDevice.bannerBrowser')) }).last().click({ timeout: 15_000 });
  return owner.getByRole('dialog');
}

const nothingStored = async (page: Page) => {
  const stored = await dumpIndexedDb(page);
  for (const secret of ['seedWrap', 'vkSeal', DID]) expect(stored).not.toContain(secret);
};

test('a new browser is approved from Settings and opens the diary', async ({ browser }) => {
  const { page, code } = await newBrowser(browser);
  await nothingStored(page);

  const dialog = await review();
  await expect(dialog.getByTestId('request-code')).toHaveText(code);
  await dialog.getByLabel(s('approveDevice.web.confirmPassphrase')).fill(PASSPHRASE);
  await dialog.getByRole('button', { name: exact('approveDevice.web.approve') }).click();
  await expect(dialog.getByRole('heading', { name: startOf('approveDevice.approvedTitle') })).toBeVisible();
  await compareKeyCheck(dialog, page);
  await dialog.getByRole('button', { name: exact('common.done') }).click();

  await expect(page.getByText(s('webApprove.approvedTitleBrowser'))).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: exact('webApprove.open') }).click();
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(DID, { timeout: 30_000 });

  // The approved browser locks and unlocks with the passphrase like any other.
  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await expect(page).toHaveURL(/\/unlock$/);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(DID);

  // ...and turns on passkey unlock (a virtual authenticator with PRF stands in for Touch ID).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true },
  });
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  // The switch is controlled: it turns on once the passkey and its seed wrap are saved.
  await page.getByRole('switch', { name: s('settings.unlockPasskey') }).click();
  await expect(page.getByRole('switch', { name: s('settings.unlockPasskey') })).toBeChecked({ timeout: 15_000 });
  await page.context().close();
});

test('a wrong passphrase approves nothing; deny leaves nothing on the waiting browser', async ({ browser }) => {
  const { page } = await newBrowser(browser);
  const dialog = await review();
  await dialog.getByLabel(s('approveDevice.web.confirmPassphrase')).fill('not the passphrase at all');
  await dialog.getByRole('button', { name: exact('approveDevice.web.approve') }).click();
  await expect(dialog.getByText(startOf('lock.web.wrongPassphrase'))).toBeVisible();
  await expect(page.getByText(s('webApprove.waiting'))).toBeVisible();

  await dialog.getByRole('button', { name: exact('approveDevice.web.deny') }).click();
  await expect(dialog.getByRole('heading', { name: s('approveDevice.deniedTitle') })).toBeVisible();
  await dialog.getByRole('button', { name: exact('approveDevice.itWasMe') }).click();

  await expect(page.getByText(s('webApprove.deniedBody'))).toBeVisible({ timeout: 15_000 });
  await nothingStored(page);
  await page.context().close();
});

test('a public key swapped by the server shows a different code on each side; offline disables the buttons', async ({ browser }) => {
  const { page, code } = await newBrowser(browser);
  await owner.route('**/v1/devices', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { devices: { status: string; boxPublicKey: string }[] };
    for (const d of body.devices) if (d.status === 'pending') d.boxPublicKey = 'A'.repeat(43);
    await route.fulfill({ response: res, json: body });
  });
  const dialog = await review();
  await expect(dialog.getByTestId('request-code')).toHaveText(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(await dialog.getByTestId('request-code').textContent()).not.toBe(code);

  await owner.context().setOffline(true);
  await expect(dialog.getByRole('button', { name: exact('approveDevice.web.approve') })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: exact('approveDevice.web.deny') })).toBeDisabled();
  await owner.context().setOffline(false);
  await owner.unroute('**/v1/devices');
  await dialog.getByRole('button', { name: exact('approveDevice.web.deny') }).click();
  await dialog.getByRole('button', { name: exact('approveDevice.itWasMe') }).click();
  await page.context().close();
});

test('a key sealed by the server shows a different key check, and the new browser keeps nothing', async ({ browser }) => {
  const sodium = await loadSodium();
  const page = await (await browser.newContext()).newPage();
  let boxPublicKey = '';
  await page.route('**/v1/auth/login', async (route) => {
    boxPublicKey = (route.request().postDataJSON() as { device: { boxPublicKey: string } }).device.boxPublicKey;
    await route.continue();
  });
  // The server answers the status poll with a vault key of its own, sealed to the new browser (audit A2).
  await page.route('**/v1/devices/*/status*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { status: string; vkSeal?: string };
    if (body.status === 'approved') body.vkSeal = base64UrlNoPad(sealVaultKey(sodium, sodium.randombytes_buf(32), fromBase64Url(boxPublicKey)));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/unlock');
  await page.getByLabel(s('common.email')).fill(EMAIL);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: exact('lock.web.unlock') }).click();
  await expect(page).toHaveURL(/\/approve$/, { timeout: 30_000 });

  const dialog = await review();
  await dialog.getByLabel(s('approveDevice.web.confirmPassphrase')).fill(PASSPHRASE);
  await dialog.getByRole('button', { name: exact('approveDevice.web.approve') }).click();
  const honest = (await dialog.getByTestId('key-check').textContent({ timeout: 15_000 })) ?? '';
  await expect(page.getByTestId('key-check')).toHaveText(/^\d{3} \d{3}$/, { timeout: 15_000 });
  expect(await page.getByTestId('key-check').textContent()).not.toBe(honest);
  await page.getByRole('button', { name: exact('webApprove.keyCheckDiffers') }).click();
  await expect(page.getByText(s('webApprove.keyCheckFailedTitle'))).toBeVisible();
  await nothingStored(page);
  await dialog.getByRole('button', { name: exact('common.done') }).click();
  await page.context().close();
});

test('an expired request goes back to Unlock with nothing stored', async ({ browser }) => {
  const { page } = await newBrowser(browser);
  await page.route('**/v1/devices/*/status*', (route) => route.fulfill({ json: { status: 'expired' } }));
  await expect(page).toHaveURL(/\/unlock$/, { timeout: 15_000 });
  await expect(page.getByText(s('webApprove.expired'))).toBeVisible();
  await nothingStored(page);
  await page.context().close();
});
