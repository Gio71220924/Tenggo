// The Worker, its local D1, and the server crypto inside workerd (decisions 32 and 33).
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import V from '../../../docs/crypto/test-vectors.json';
import { checkAuthKey, checkLoginSignature, checkStatusSignature, emailCodeDigest, fakeKdfSalt, fakeRecoverySalt } from '@tenggo/core/server';

const b = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');

describe('runtime', () => {
  it('serves /health', async () => {
    const res = await exports.default.fetch('http://api.test/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('has a local D1', async () => {
    expect(await env.DB.prepare('select 1 as one').first()).toEqual({ one: 1 });
  });

  it('reproduces the server-side test vectors with WebCrypto', async () => {
    expect(await checkAuthKey(b(V.passphraseKdf.authKey.key), b(V.passphraseKdf.authHashSha256))).toBe(true);
    expect(hex(await fakeKdfSalt(b(V.server.fakeSalt.secret), V.server.fakeSalt.email))).toBe(V.server.fakeSalt.salt);
    expect(hex(await fakeRecoverySalt(b(V.server.fakeRecoverySalt.secret), V.server.fakeRecoverySalt.email))).toBe(V.server.fakeRecoverySalt.salt);
    const c = V.server.emailCodeHash;
    expect(hex(await emailCodeDigest(b(c.secret), c.email, c.code))).toBe(c.hash);
    const pub = b(V.deviceKeys.ed25519.publicKey);
    const l = V.loginSignature;
    expect(await checkLoginSignature(pub, l.deviceId, b(l.challenge), b(l.signature))).toBe(true);
    const st = V.statusSignature;
    expect(await checkStatusSignature(pub, st.deviceId, st.unixSeconds, b(st.signature))).toBe(true);
  });
});
