// The installed app's offline shell (milestone 4, decision 49): after one visit the app opens and unlocks with
// the network off, and the service worker cache holds only this build's own files, never API data or entries.
import { expect, test } from '@playwright/test';
import { outboxSize, s, setUpAccount, startOf } from './helpers';

const PASSPHRASE = 'orange river quiet lamp';
const DID = 'Drafted the offline launch checklist';

test('opens and unlocks offline; the cache holds only the app shell', async ({ page, context }) => {
  await setUpAccount(page, `offline-${Date.now()}@example.com`, PASSPHRASE);
  await page.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(page.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).active)).toBe(true);

  const cached = await page.evaluate(async () => {
    const out: { url: string; body: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push({ url: req.url, body: (await (await cache.match(req))?.text()) ?? '' });
    }
    return out;
  });
  const origin = new URL(page.url()).origin;
  expect(cached.length).toBeGreaterThan(0);
  for (const { url, body } of cached) {
    expect(url.startsWith(origin), url).toBe(true);
    expect(new URL(url).pathname).toMatch(/^\/(index\.html|manifest\.webmanifest|assets\/.+|[\w-]+\.(png|svg))$/);
    expect(body).not.toContain(DID);
  }

  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveURL(/\/unlock$/);
  await page.getByLabel(s('common.passphrase')).fill(PASSPHRASE);
  await page.getByRole('button', { name: s('lock.web.unlock'), exact: true }).click();
  await expect(page.getByLabel(s('entry.didWeb'))).toHaveValue(DID);
  await context.setOffline(false);
});
