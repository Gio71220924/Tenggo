// Security emails (spec "Notifications"; decisions 73 and 74). Plain text from en.json with the device label only:
// never entry content, keys, codes or the passphrase. Sent after the action is committed; a failure doesn't undo it.
import type { Context } from 'hono';
import en from '../../../docs/strings/en.json';
import type { AppEnv, Deps } from './http';

export type Alert = 'newDevice' | 'deviceApproved' | 'recoveryUsed' | 'passphraseChanged' | 'accountDeleted';

export async function securityEmail(c: Context<AppEnv>, deps: Deps, to: string, alert: Alert, device = '') {
  const message = { to, subject: en.emails[`${alert}Subject`], text: en.emails[`${alert}Body`].replace('{device}', device) };
  // Name only in the log: a message could hold the address (hard rule 2).
  const sending = deps.sendEmail(c.env, message).catch((err: unknown) => console.error('Security email failed:', err instanceof Error ? err.name : 'unknown'));
  try {
    c.executionCtx.waitUntil(sending);
  } catch {
    // No execution context (tests, local calls): finish before answering.
    await sending;
  }
}
