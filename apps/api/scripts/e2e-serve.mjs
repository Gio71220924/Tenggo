/* global process, URL */
// The local API for Playwright (decision 41): a fresh local D1 with the test-only outbox, codes delivered
// into it, fixed test secrets, and every line the Worker prints teed to a log that the tests scan.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const persist = '.wrangler/e2e';
const run = (args) => execFileSync(process.execPath, [wrangler, ...args], { cwd, stdio: 'inherit', env: { ...process.env, CI: 'true' } });

rmSync(`${cwd}/${persist}`, { recursive: true, force: true });
mkdirSync(`${cwd}/${persist}`, { recursive: true });
run(['d1', 'migrations', 'apply', 'tenggo', '--local', '--persist-to', persist]);
run(['d1', 'execute', 'tenggo', '--local', '--persist-to', persist, '--file', 'test/dev-outbox.sql']);

// Test-only secrets: fixed values, never used anywhere else.
const vars = {
  EMAIL_TRANSPORT: 'test-outbox',
  FAKE_SALT_SECRET: '00'.repeat(32),
  EMAIL_CODE_SECRET: '01'.repeat(32),
  ACCESS_TOKEN_SECRET: '02'.repeat(32),
  VAPID_PRIVATE_KEY: 'i3J56mcG-SONX9bo2R97HHPsE0mPaPfDVPT4Z7oLzJc',
};
const log = createWriteStream(`${cwd}/${persist}/api.log`);
const child = spawn(
  process.execPath,
  [wrangler, 'dev', '--port', '8787', '--persist-to', persist, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])],
  { cwd, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
);
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    log.write(chunk);
    process.stdout.write(chunk);
  });
}
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
