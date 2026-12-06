// Decision 41: the test-outbox transport writes to dev_outbox, and fails where that table does not exist.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { sendEmail } from '../src/email';
import outboxSql from './dev-outbox.sql?raw';

const message = { to: 'gio@example.com', subject: 'Your Tenggo code: 123456', text: 'code 123456' };

describe('test-outbox transport', () => {
  it('refuses without the test-only table, then delivers into it', async () => {
    const testEnv = { ...env, EMAIL_TRANSPORT: 'test-outbox' };
    await expect(sendEmail(testEnv, message)).rejects.toThrow(/dev_outbox/);
    await env.DB.exec(outboxSql.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim());
    await sendEmail(testEnv, message);
    const row = await env.DB.prepare('select to_addr, subject, body from dev_outbox').first();
    expect(row).toEqual({ to_addr: message.to, subject: message.subject, body: message.text });
  });

  it('uses Resend by default (no key in tests)', async () => {
    await expect(sendEmail(env, message)).rejects.toThrow('RESEND_API_KEY is not set');
  });
});
