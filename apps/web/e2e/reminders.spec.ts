// Web reminders (decisions 80 to 84): Settings turns this browser's Daily Reminder on and off and changes its
// schedule on the API; a refused permission says why; a push shows the fixed reminder from the service worker.
// The browser's push service is stood in for, since a headless browser has none.
import { expect, test, type Browser } from '@playwright/test';
import { d1, s, setUpAccount } from './helpers';

const PASSPHRASE = 'orange river quiet lamp';

// The headless shell always refuses notifications; full Chromium in new headless mode honours granted permissions.
test.use({ channel: 'chromium' });

/** A page whose PushManager hands out a fake subscription on a known push service, with notifications allowed or refused. */
async function pageWithPush(browser: Browser, allow: boolean) {
  const context = await browser.newContext({ timezoneId: 'Asia/Jakarta', permissions: allow ? ['notifications'] : [] });
  await context.addInitScript((granted) => {
    let current: { endpoint: string; unsubscribe: () => Promise<boolean> } | null = null;
    PushManager.prototype.subscribe = async () => {
      current = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${Math.random().toString(36).slice(2)}`,
        unsubscribe: async () => {
          current = null;
          return true;
        },
      };
      return current as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async () => current as unknown as PushSubscription | null;
    if (!granted) {
      // Not yet asked, then refused when asked.
      let state: NotificationPermission = 'default';
      Object.defineProperty(Notification, 'permission', { get: () => state });
      Notification.requestPermission = async () => (state = 'denied');
    }
  }, allow);
  return context.newPage();
}

const rowsFor = (email: string) =>
  d1<{ time: string; days: number; time_zone: string; endpoint: string }>(
    `select r.time, r.days, r.time_zone, r.endpoint from reminders r join accounts a on a.id = r.account_id where a.email_norm = '${email}'`,
  );

test('turn the daily reminder on, change it, and turn it off', async ({ browser }) => {
  const email = `remind-${Date.now()}@example.com`;
  const page = await pageWithPush(browser, true);
  await setUpAccount(page, email, PASSPHRASE);
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await expect(page.getByText(s('settings.remindersFooterBrowser'))).toBeVisible();

  await page.getByRole('switch', { name: s('settings.dailyReminder') }).click();
  await expect(page.getByLabel(s('settings.time'))).toHaveValue('17:00', { timeout: 15_000 });
  await expect.poll(() => rowsFor(email)).toEqual([expect.objectContaining({ time: '17:00', days: 31, time_zone: 'Asia/Jakarta' })]);
  expect(rowsFor(email)[0]?.endpoint).toMatch(/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/e2e-/);

  await page.getByLabel(s('settings.time')).selectOption('18:30');
  await expect.poll(() => rowsFor(email)[0]?.time).toBe('18:30');
  await page.getByLabel(s('settings.days')).selectOption({ label: s('settings.daysEveryDay') });
  await expect.poll(() => rowsFor(email)[0]?.days).toBe(127);

  await page.getByRole('switch', { name: s('settings.dailyReminder') }).click();
  await expect.poll(() => rowsFor(email)).toEqual([]);
  await expect(page.getByLabel(s('settings.time'))).toHaveCount(0);
  await page.context().close();
});

test('a refused notification permission says why and stores nothing', async ({ browser }) => {
  const email = `remind-no-${Date.now()}@example.com`;
  const page = await pageWithPush(browser, false);
  await setUpAccount(page, email, PASSPHRASE);
  await page.getByRole('link', { name: s('tabs.settings') }).click();
  await page.getByRole('switch', { name: s('settings.dailyReminder') }).click();
  await expect(page.getByText(s('settings.remindersBlocked'))).toBeVisible();
  await expect(page.getByRole('switch', { name: s('settings.dailyReminder') })).not.toBeChecked();
  expect(rowsFor(email)).toEqual([]);
  await page.context().close();
});

test('the built service worker shows the fixed reminder for a push', async ({ request }) => {
  // A real push needs the browser's push service, checked on a phone in UAT; here: the text the worker shows is
  // en.json's, put in at build time, and the push handler shows it without reading the push.
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).toContain(JSON.stringify({ title: s('notifications.reminderTitle'), body: s('notifications.reminderBody') }));
  expect(sw).toMatch(/addEventListener\('push', \(event\) => \{\s*event\.waitUntil\(self\.registration\.showNotification\(REMINDER\.title/);
  expect(sw).not.toContain('__REMINDER__');
});
