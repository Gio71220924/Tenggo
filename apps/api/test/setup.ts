// Applies migrations/ to the test D1, and empties every table before each test: storage is shared
// between the tests of one file.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const TABLES = ['reminders', 'items', 'devices', 'security_events', 'auth_attempts', 'email_codes', 'accounts'];

beforeEach(async () => {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`delete from ${t}`)));
});
