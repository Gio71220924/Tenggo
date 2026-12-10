import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside workerd with a local D1, the same runtime `wrangler dev` uses (decision 33).
// Test-only secrets: fixed values, never used anywhere else.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.toml' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(fileURLToPath(new URL('./migrations', import.meta.url))),
          FAKE_SALT_SECRET: '00'.repeat(32),
          EMAIL_CODE_SECRET: '01'.repeat(32),
          ACCESS_TOKEN_SECRET: '02'.repeat(32),
          // Test-only VAPID private scalar; its public half is VAPID_PUBLIC_KEY in [vars].
          VAPID_PRIVATE_KEY: 'i3J56mcG-SONX9bo2R97HHPsE0mPaPfDVPT4Z7oLzJc',
        },
      },
    })),
  ],
  test: { setupFiles: ['./test/setup.ts'] },
});
