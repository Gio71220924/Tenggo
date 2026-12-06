// Phone layout (milestone 4, decision 47): at 390 × 844 with touch, every screen fits, tabs sit at the bottom,
// Lock moves to Settings, and no field is small enough for iOS to zoom into.
import { expect, test, type Page } from '@playwright/test';
import { s, setUpAccount } from './helpers';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const noSideScroll = async (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('every screen fits a phone, with tabs at the bottom', async ({ page }) => {
  await setUpAccount(page, `phone-${Date.now()}@example.com`, 'orange river quiet lamp');
  await noSideScroll(page);

  const tabs = page.getByRole('navigation');
  const box = await tabs.boundingBox();
  expect(box && box.y + box.height).toBeGreaterThan(844 - 120);
  expect(box && box.width).toBeGreaterThan(300);

  for (const [tab, heading] of [
    ['tabs.history', 'history.title'],
    ['tabs.settings', 'settings.title'],
    ['tabs.today', 'today.title'],
  ] as const) {
    await tabs.getByRole('link', { name: s(tab) }).click();
    await expect(page.getByRole('heading', { name: s(heading), level: 1 })).toBeVisible();
    await noSideScroll(page);
    for (const field of await page.locator('input:not([type=checkbox]):not([type=radio]):visible, textarea:visible, select:visible').all()) {
      expect(parseFloat(await field.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    }
  }

  await tabs.getByRole('link', { name: s('tabs.settings') }).click();
  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await expect(page).toHaveURL(/\/unlock$/);
  await noSideScroll(page);
});
