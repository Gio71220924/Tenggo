// The installable app (milestone 4): manifest, icons and home screen tags in the production build.
import { expect, test } from '@playwright/test';
import { s } from './helpers';

test('manifest and icons make the app installable', async ({ page, request }) => {
  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    name: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string }[];
  };
  expect(manifest).toMatchObject({ name: s('common.appName'), display: 'standalone', start_url: '/today' });
  expect(manifest.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512']);
  for (const href of [...manifest.icons.map((i) => i.src), '/apple-touch-icon.png', '/favicon.svg', '/favicon-32.png']) {
    const res = await request.get(href);
    expect(res.status(), href).toBe(200);
  }

  await page.goto('/');
  for (const selector of ['link[rel="manifest"]', 'link[rel="apple-touch-icon"]', 'meta[name="theme-color"]']) {
    await expect(page.locator(selector).first()).toBeAttached();
  }
});
