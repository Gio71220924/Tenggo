// Web reminders (decisions 81, 83, 85): the VAPID authorization verifies against the sender's public key, and only
// the browsers' push services and well-formed schedules are accepted.
import { describe, expect, it } from 'vitest';
import { ReminderRequest, base64UrlNoPad, fromBase64Url, isPushEndpoint, utf8, vapidAuthorization } from '../src/server';

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const point = new Uint8Array([4, ...fromBase64Url(jwk.x ?? ''), ...fromBase64Url(jwk.y ?? '')]);
  return { publicKey: base64UrlNoPad(point), privateKey: jwk.d ?? '', verifyKey: pair.publicKey };
}

describe('VAPID', () => {
  it('signs an ES256 token for the push service origin that the public key verifies', async () => {
    const k = await keyPair();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
    const header = await vapidAuthorization(endpoint, k.publicKey, k.privateKey, 'https://tenggo-diary.vercel.app', 1_800_000_000);
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, head, body, sig, key] = match as unknown as string[];
    expect(key).toBe(k.publicKey);
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(head ?? '')))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(body ?? '')))).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_800_000_000 + 12 * 3600,
      sub: 'https://tenggo-diary.vercel.app',
    });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.verifyKey, new Uint8Array(fromBase64Url(sig ?? '')), new Uint8Array(utf8(`${head}.${body}`)));
    expect(ok).toBe(true);
  });

  it('refuses a public key that is not an uncompressed P-256 point', async () => {
    const k = await keyPair();
    await expect(vapidAuthorization('https://fcm.googleapis.com/x', base64UrlNoPad(new Uint8Array(33)), k.privateKey, 'https://a.b', 0)).rejects.toThrow();
  });
});

describe('push endpoints and schedules', () => {
  it('accepts only https endpoints on the known push services', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/QAbc',
    ]) {
      expect(isPushEndpoint(ok), ok).toBe(true);
    }
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/x',
      'https://evil.example/fcm.googleapis.com',
      'https://fcm.googleapis.com.evil.example/x',
      'https://notify.windows.com.evil.example/x',
      'https://127.0.0.1/x',
      'not a url',
    ]) {
      expect(isPushEndpoint(bad), bad).toBe(false);
    }
  });

  it('takes a time in 15-minute steps and a 7-day mask', () => {
    const base = { endpoint: 'https://web.push.apple.com/QAbc', timeZone: 'Asia/Jakarta' };
    expect(ReminderRequest.safeParse({ ...base, time: '17:00', days: 31 }).success).toBe(true);
    expect(ReminderRequest.safeParse({ ...base, time: '17:05', days: 31 }).success).toBe(false);
    expect(ReminderRequest.safeParse({ ...base, time: '24:00', days: 31 }).success).toBe(false);
    expect(ReminderRequest.safeParse({ ...base, time: '17:00', days: 0 }).success).toBe(false);
    expect(ReminderRequest.safeParse({ ...base, time: '17:00', days: 128 }).success).toBe(false);
    expect(ReminderRequest.safeParse({ ...base, endpoint: 'http://web.push.apple.com/x', time: '17:00', days: 1 }).success).toBe(false);
  });
});
