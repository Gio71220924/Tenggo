// Milestone 6, PDF export (decision 68): core's export document in the print view, styled under the strict CSP,
// with the not-encrypted warning and the page number on every page.
import { expect, test } from '@playwright/test';
import { exact, outboxSize, s, setUpAccount, startOf } from './helpers';

const DID = 'Prepared the quarterly export';

test('export PDF prints the export document with the warning on every page', async ({ page }) => {
  const cspViolations: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) cspViolations.push(m.text());
  });
  // Headless print returns at once and fires afterprint, which removes the frame: keep it to inspect.
  await page.addInitScript(() => (window.print = () => undefined));
  await setUpAccount(page, `export-${Date.now()}@example.com`, 'orange river quiet lamp');
  await page.getByLabel(s('entry.didWeb')).fill(DID);
  await expect(page.getByText(startOf('entry.savedWeb'))).toBeVisible();
  await expect.poll(() => outboxSize(page), { timeout: 30_000 }).toBe(0);

  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await page.getByRole('link', { name: s('settings.exportAll') }).click();
  await expect(page.getByRole('button', { name: exact('export.formatPdf') })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: s('export.exportAs').replace('{format}', s('export.formatPdf')) }).click();

  const frame = page.frameLocator('#tenggo-print');
  await expect(frame.locator('.page')).toHaveCount(2);
  await expect(frame.locator('footer')).toHaveCount(2);
  for (const footer of await frame.locator('footer').all()) await expect(footer).toContainText(s('exportFile.footer'));
  await expect(frame.locator('footer').last()).toContainText(s('exportFile.pageOf').replace('{page}', '2').replace('{total}', '2'));
  await expect(frame.locator('.day')).toContainText(DID);
  // The constructed stylesheet applied: the footer is laid out as the artboard has it.
  await expect(frame.locator('footer').first()).toHaveCSS('display', 'flex');
  expect(await frame.locator('style').count()).toBe(0);
  expect(cspViolations).toEqual([]);

  // Decision 90: the decrypted print frame goes with the lock.
  await page.getByRole('button', { name: s('status.lockNowA11y') }).click();
  await expect(page).toHaveURL(/\/unlock$/);
  await expect(page.locator('#tenggo-print')).toHaveCount(0);
});
