// The one place that sends email (spec "Decisions": Resend behind one function).
import type { EmailMessage } from './http';

export async function sendWithResend(env: Cloudflare.Env, message: EmailMessage): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [message.to], subject: message.subject, text: message.text }),
  });
  // Status only: the response body could echo the message.
  if (!res.ok) throw new Error(`Resend responded ${res.status}`);
}

/**
 * Decision 41: with EMAIL_TRANSPORT=test-outbox, messages go to the dev_outbox table, which only the
 * local Playwright run creates (test/dev-outbox.sql, never applied remotely). Without that table the
 * insert fails, so a deployed Worker cannot be switched to it by a stray variable.
 */
export async function sendToTestOutbox(env: Cloudflare.Env, message: EmailMessage): Promise<void> {
  await env.DB.prepare('insert into dev_outbox (to_addr, subject, body, created_at) values (?, ?, ?, ?)')
    .bind(message.to, message.subject, message.text, Date.now())
    .run();
}

export const sendEmail = (env: Cloudflare.Env, message: EmailMessage) =>
  env.EMAIL_TRANSPORT === 'test-outbox' ? sendToTestOutbox(env, message) : sendWithResend(env, message);
