// API-side crypto, imported as `@tenggo/core/server` (decision 32). WebCrypto only: libsodium cannot load
// in workerd. Same rules as crypto.ts and docs/crypto/crypto-spec.md; the test vectors run against both.
import { base64UrlNoPad, fromBase64Url, utf8 } from './bytes';
import { approvalMessage, loginMessage, statusMessage } from './crypto';

export { base64UrlNoPad, fromBase64Url, fromHex, toHex, utf8 } from './bytes';
export { approvalMessage, loginMessage, normalizeEmail, statusMessage } from './crypto';
export * from './wire';

/** WebCrypto wants buffers it owns; copying also detaches callers' views. */
const own = (b: Uint8Array) => new Uint8Array(b);
const subtle = () => crypto.subtle;

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export const sha256 = async (data: Uint8Array) => new Uint8Array(await subtle().digest('SHA-256', own(data)));

export async function hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const k = await subtle().importKey('raw', own(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, own(message)));
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function verifyEd25519(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  try {
    const key = await subtle().importKey('raw', own(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await subtle().verify('Ed25519', key, own(signature), own(message));
  } catch {
    return false;
  }
}

// crypto-spec §1 and §3: the server keeps SHA-256 of auth keys and compares in constant time.
export const checkAuthKey = async (authKey: Uint8Array, storedHash: Uint8Array) =>
  storedHash.length === 32 && constantTimeEqual(await sha256(authKey), storedHash);

// crypto-spec §8.
export const fakeKdfSalt = async (secret: Uint8Array, emailNorm: string) => (await hmacSha256(secret, utf8(emailNorm))).slice(0, 16);
/** Its own HMAC key, so it can never equal a fake KDF salt for some other email (no enumeration by comparing them). */
export const fakeRecoverySalt = async (secret: Uint8Array, emailNorm: string) =>
  (await hmacSha256(await hmacSha256(secret, utf8('tenggo/fake-recovery-salt/v1')), utf8(emailNorm))).slice(0, 16);
export const emailCodeDigest = (secret: Uint8Array, emailNorm: string, code: string) => hmacSha256(secret, utf8(`${emailNorm}:${code}`));

// crypto-spec §7.
export const checkLoginSignature = (publicKey: Uint8Array, deviceId: string, challenge: Uint8Array, signature: Uint8Array) =>
  verifyEd25519(publicKey, loginMessage(deviceId, challenge), signature);
export const checkApprovalSignature = (publicKey: Uint8Array, requestId: string, vkVersion: number, sealed: Uint8Array, signature: Uint8Array) =>
  verifyEd25519(publicKey, approvalMessage(requestId, vkVersion, sealed), signature);
export const checkStatusSignature = (publicKey: Uint8Array, deviceId: string, unixSeconds: number, signature: Uint8Array) =>
  verifyEd25519(publicKey, statusMessage(deviceId, unixSeconds), signature);

// Access tokens (crypto-spec §8): opaque to clients, HMAC under ACCESS_TOKEN_SECRET.

export const ACCESS_TOKEN_SECONDS = 15 * 60;

export interface AccessClaims {
  deviceId: string;
  accountId: string;
  /** Unix seconds. */
  expiresAt: number;
}

export async function signAccessToken(secret: Uint8Array, c: AccessClaims): Promise<string> {
  const body = base64UrlNoPad(utf8(JSON.stringify({ d: c.deviceId, a: c.accountId, e: c.expiresAt })));
  return `${body}.${base64UrlNoPad(await hmacSha256(secret, utf8(body)))}`;
}

/** The claims, or null when the token is malformed, forged or expired. */
export async function readAccessToken(secret: Uint8Array, token: string, nowSeconds: number): Promise<AccessClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body = '', mac = ''] = parts;
  try {
    if (!constantTimeEqual(await hmacSha256(secret, utf8(body)), fromBase64Url(mac))) return null;
    const c: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(body)));
    if (typeof c !== 'object' || c === null) return null;
    const { d, a, e } = c as Record<string, unknown>;
    if (typeof d !== 'string' || typeof a !== 'string' || typeof e !== 'number' || !Number.isInteger(e) || e <= nowSeconds) return null;
    return { deviceId: d, accountId: a, expiresAt: e };
  } catch {
    return null;
  }
}

/**
 * Web Push sender authorization (RFC 8292, decision 81): an ES256 JWT for the push service's origin, valid 12 hours,
 * with `sub` naming the sender. Returns the `Authorization` header value. `publicKey` is the uncompressed P-256 point,
 * `privateKey` its scalar, both base64url.
 */
export async function vapidAuthorization(endpoint: string, publicKey: string, privateKey: string, subject: string, nowSeconds: number): Promise<string> {
  const point = fromBase64Url(publicKey);
  if (point.length !== 65 || point[0] !== 4) throw new Error('VAPID public key must be an uncompressed P-256 point');
  const jwk = { kty: 'EC', crv: 'P-256', d: privateKey, x: base64UrlNoPad(point.slice(1, 33)), y: base64UrlNoPad(point.slice(33)) };
  const key = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: object) => base64UrlNoPad(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: subject })}`;
  // WebCrypto's ECDSA signature is already r || s (64 bytes), the JWS form.
  const signature = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, own(utf8(unsigned))));
  return `vapid t=${unsigned}.${base64UrlNoPad(signature)}, k=${publicKey}`;
}
