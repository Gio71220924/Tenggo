// The API's WebCrypto helpers (`@tenggo/core/server`) against the same test vectors as the libsodium code.
import { describe, expect, it } from 'vitest';
import V from '../../../docs/crypto/test-vectors.json';
import {
  base64UrlNoPad,
  checkApprovalSignature,
  checkAuthKey,
  checkLoginSignature,
  checkStatusSignature,
  constantTimeEqual,
  emailCodeDigest,
  fakeKdfSalt,
  fakeRecoverySalt,
  fromBase64Url,
  hmacSha256,
  randomBytes,
  readAccessToken,
  sha256,
  signAccessToken,
  utf8,
  verifyEd25519,
} from '../src/server';

const b = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const flip = (bytes: Uint8Array, i: number) => {
  const out = bytes.slice();
  out[i] = (out[i] ?? 0) ^ 0x01;
  return out;
};
const signPub = b(V.deviceKeys.ed25519.publicKey);

describe('server crypto reproduces the test vectors', () => {
  it('auth hashes and the constant-time check', async () => {
    expect(hex(await sha256(b(V.passphraseKdf.authKey.key)))).toBe(V.passphraseKdf.authHashSha256);
    expect(hex(await sha256(b(V.recoveryKey.authKey.key)))).toBe(V.recoveryKey.recoveryAuthHashSha256);
    const stored = b(V.passphraseKdf.authHashSha256);
    expect(await checkAuthKey(b(V.passphraseKdf.authKey.key), stored)).toBe(true);
    expect(await checkAuthKey(flip(b(V.passphraseKdf.authKey.key), 3), stored)).toBe(false);
    expect(await checkAuthKey(b(V.passphraseKdf.authKey.key), stored.subarray(0, 31))).toBe(false);
  });

  it('fake salts and the email code hash', async () => {
    const f = V.server.fakeSalt;
    expect(hex(await fakeKdfSalt(b(f.secret), f.email))).toBe(f.salt);
    const r = V.server.fakeRecoverySalt;
    expect(hex(await fakeRecoverySalt(b(r.secret), r.email))).toBe(r.salt);
    const c = V.server.emailCodeHash;
    expect(hex(await emailCodeDigest(b(c.secret), c.email, c.code))).toBe(c.hash);
  });

  it('a fake recovery salt never equals the fake KDF salt of a crafted email', async () => {
    const secret = b(V.server.fakeSalt.secret);
    expect(hex(await fakeKdfSalt(secret, 'recovery:gio@example.com'))).not.toBe(hex(await fakeRecoverySalt(secret, 'gio@example.com')));
  });

  it('login, approval and status signatures', async () => {
    const l = V.loginSignature;
    expect(await checkLoginSignature(signPub, l.deviceId, b(l.challenge), b(l.signature))).toBe(true);
    expect(await checkLoginSignature(signPub, 'd-0002', b(l.challenge), b(l.signature))).toBe(false);
    const a = V.approvalSignature;
    expect(await checkApprovalSignature(signPub, a.requestId, 1, b(V.vaultSeal.sealed), b(a.signature))).toBe(true);
    expect(await checkApprovalSignature(signPub, a.requestId, 2, b(V.vaultSeal.sealed), b(a.signature))).toBe(false);
    const st = V.statusSignature;
    expect(await checkStatusSignature(signPub, st.deviceId, st.unixSeconds, b(st.signature))).toBe(true);
    expect(await checkStatusSignature(signPub, st.deviceId, st.unixSeconds + 1, b(st.signature))).toBe(false);
  });

  it('rejects keys and signatures of the wrong size', async () => {
    const msg = utf8('x');
    expect(await verifyEd25519(signPub.subarray(0, 31), msg, new Uint8Array(64))).toBe(false);
    expect(await verifyEd25519(signPub, msg, new Uint8Array(63))).toBe(false);
  });
});

describe('access tokens', () => {
  const secret = b('11'.repeat(32));
  const claims = { deviceId: 'd-1', accountId: 'a-1', expiresAt: 2_000 };

  it('round-trip until they expire', async () => {
    const token = await signAccessToken(secret, claims);
    expect(await readAccessToken(secret, token, 1_999)).toEqual(claims);
    expect(await readAccessToken(secret, token, 2_000)).toBeNull();
  });

  it('reject forged, tampered and malformed tokens', async () => {
    const token = await signAccessToken(secret, claims);
    const [body = '', mac = ''] = token.split('.');
    const otherBody = base64UrlNoPad(utf8(JSON.stringify({ d: 'd-2', a: 'a-1', e: 2_000 })));
    expect(await readAccessToken(b('22'.repeat(32)), token, 0)).toBeNull();
    expect(await readAccessToken(secret, `${otherBody}.${mac}`, 0)).toBeNull();
    expect(await readAccessToken(secret, `${body}.${mac.slice(0, -2)}AA`, 0)).toBeNull();
    for (const bad of ['', 'abc', `${token}.x`, `${body}.!!`, '.']) expect(await readAccessToken(secret, bad, 0)).toBeNull();
  });

  it('reject correctly signed tokens with the wrong claims', async () => {
    const signed = async (json: string) => {
      const body = base64UrlNoPad(utf8(json));
      return `${body}.${base64UrlNoPad(await hmacSha256(secret, utf8(body)))}`;
    };
    for (const json of ['"x"', 'null', '{"d":"d","a":"a","e":1.5}', '{"d":1,"a":"a","e":5}', '{"d":"d","a":"a"}', 'not json']) {
      expect(await readAccessToken(secret, await signed(json), 0)).toBeNull();
    }
  });
});

describe('helpers', () => {
  it('constant-time equality', () => {
    expect(constantTimeEqual(b('0102'), b('0102'))).toBe(true);
    expect(constantTimeEqual(b('0102'), b('0103'))).toBe(false);
    expect(constantTimeEqual(b('0102'), b('01'))).toBe(false);
  });

  it('random bytes', () => {
    expect(randomBytes(32).length).toBe(32);
    expect(hex(randomBytes(16))).not.toBe(hex(randomBytes(16)));
  });

  it('base64url round-trips and rejects anything else', () => {
    for (let n = 0; n <= 40; n++) {
      const bytes = randomBytes(n);
      expect(hex(fromBase64Url(base64UrlNoPad(bytes)))).toBe(hex(bytes));
    }
    for (const bad of ['Zg==', 'Zm+v', 'Zm/v', 'Z', 'Zh']) expect(() => fromBase64Url(bad)).toThrow(RangeError);
  });
});
