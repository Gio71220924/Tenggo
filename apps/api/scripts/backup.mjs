/* global process, console, URL */
// D1 backups (decision 71), encrypted with age so a public repo's CI artifact stays unreadable.
//   node scripts/backup.mjs keygen <identity-file>        new key pair: the identity (private) goes to the file, which
//                                                          must not exist yet; the public key goes to docs/backup-public-key.txt
//   node scripts/backup.mjs encrypt <dump.sql> <out.age>   encrypt to the public key in the repo (CI)
//   node scripts/backup.mjs restore <in.age> <identity-file> [persist-dir]
//                                                          decrypt into a fresh local D1 and print its row counts
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as age from 'age-encryption';

const PUBLIC_KEY = fileURLToPath(new URL('../../../docs/backup-public-key.txt', import.meta.url));
const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const TABLES = ['accounts', 'devices', 'items', 'security_events', 'auth_attempts', 'email_codes'];

const wrangler = (args) =>
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
    cwd: API_DIR,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });

const [cmd, a, b, c] = process.argv.slice(2);

if (cmd === 'keygen' && a) {
  const identity = await age.generateX25519Identity();
  writeFileSync(a, `${identity}\n`, { flag: 'wx', mode: 0o600 });
  writeFileSync(PUBLIC_KEY, `${await age.identityToRecipient(identity)}\n`);
  console.log(`Identity written to ${a}; public key to docs/backup-public-key.txt`);
} else if (cmd === 'encrypt' && a && b) {
  const e = new age.Encrypter();
  e.addRecipient(readFileSync(PUBLIC_KEY, 'utf8').trim());
  writeFileSync(b, await e.encrypt(readFileSync(a)));
} else if (cmd === 'restore' && a && b) {
  const persist = c ?? '.wrangler/restore';
  if (existsSync(join(API_DIR, persist))) throw new Error(`${persist} exists; restore needs a fresh directory`);
  const d = new age.Decrypter();
  d.addIdentity(readFileSync(b, 'utf8').trim());
  const dir = mkdtempSync(join(tmpdir(), 'tenggo-restore-'));
  const sql = join(dir, 'dump.sql');
  try {
    writeFileSync(sql, await d.decrypt(readFileSync(a), 'text'), { mode: 0o600 });
    wrangler(['d1', 'execute', 'tenggo', '--local', '--persist-to', persist, '--file', sql]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const counts = TABLES.map((t) => `(select count(*) from ${t}) as ${t}`).join(', ');
  const out = JSON.parse(wrangler(['d1', 'execute', 'tenggo', '--local', '--persist-to', persist, '--json', '--command', `select ${counts}`]));
  console.log(JSON.stringify(out[0].results[0]));
} else {
  console.error('Usage: backup.mjs keygen <identity-file> | encrypt <dump.sql> <out.age> | restore <in.age> <identity-file> [persist-dir]');
  process.exit(1);
}
