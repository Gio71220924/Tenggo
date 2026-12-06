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
