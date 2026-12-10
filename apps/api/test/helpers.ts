// Test harness: the app with a fake clock and a fake email sender, plus a WebCrypto client (libsodium
// cannot load in workerd; the server only needs real Ed25519 keys and hashes, which WebCrypto makes).
import { env } from 'cloudflare:workers';
import type { z } from 'zod';
import {
  ChallengeResponse,
  CreateAccountResponse,
  ErrorBody,
  LoginResponse,
  TokenResponse,
  base64UrlNoPad,
  fromBase64Url,
  loginMessage,
  randomBytes,
  sha256,
} from '@tenggo/core/server';
import { createApp, type EmailMessage } from '../src/app';

export const b64 = base64UrlNoPad;
export const rand = (n: number) => b64(randomBytes(n));
export const kdfParams = { opslimit: 3, memlimit: 64 * 1024 * 1024 };
export const START = Date.UTC(2026, 11, 7, 9, 0, 0);
export const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';

export interface Reply {
  status: number;
  body: unknown;
}

export interface CallOptions {
  token?: string;
  ip?: string;
  ua?: string;
}

export function harness() {
  const outbox: EmailMessage[] = [];
  let clock = START;
  const app = createApp({
    now: () => clock,
    sendEmail: async (_env, message) => {
      outbox.push(message);
    },
  });
  async function call(method: string, path: string, body?: unknown, opts: CallOptions = {}): Promise<Reply> {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': opts.ip ?? '203.0.113.7' };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.ua) headers['user-agent'] = opts.ua;
    const init = body === undefined ? { method, headers } : { method, headers, body: JSON.stringify(body) };
    const res = await app.fetch(new Request(`http://api.test${path}`, init), env);
    return { status: res.status, body: await res.json() };
  }
  return {
    outbox,
    call,
    tick: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}
export type Harness = ReturnType<typeof harness>;

/** Parses a reply with a wire schema, so every test also checks the response shape. */
export const parse = <S extends z.ZodType>(schema: S, r: Reply): z.output<S> => schema.parse(r.body);
export const errorOf = (r: Reply) => ErrorBody.parse(r.body);

export const codeFrom = (m: EmailMessage | undefined) => /(\d{6})/.exec(m?.subject ?? '')?.[1] ?? '';

export async function newDevice(platform: 'ios' | 'web' = 'web') {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  return {
    body: { platform, boxPublicKey: rand(32), signPublicKey: b64(pub) },
    sign: async (message: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, message)),
  };
}
export type TestDevice = Awaited<ReturnType<typeof newDevice>>;

export async function signUp(h: Harness, email = 'gio@example.com', opts: CallOptions = {}) {
  await h.call('POST', '/v1/accounts/email-code', { email }, opts);
  const code = codeFrom(h.outbox.at(-1));
  const authKey = randomBytes(32);
  const recoveryAuthKey = randomBytes(32);
  const device = await newDevice();
  const keys = {
    kdfSalt: rand(16),
    kdfParams,
    authHash: b64(await sha256(authKey)),
    recoverySalt: rand(16),
    recoveryAuthHash: b64(await sha256(recoveryAuthKey)),
    recoveryWrap: rand(72),
  };
  const r = await h.call('POST', '/v1/accounts', { email, code, ...keys, device: { ...device.body, vkSeal: rand(80) } }, opts);
  const { accountId, deviceId } = parse(CreateAccountResponse, r);
  return { email, authKey, recoveryAuthKey, keys, device, accountId, deviceId };
}
export type TestAccount = Awaited<ReturnType<typeof signUp>>;

/** Logs in with a new device, which waits as pending. */
export async function login(h: Harness, user: TestAccount, opts: CallOptions = {}) {
  const device = await newDevice();
  const r = await h.call('POST', '/v1/auth/login', { email: user.email, authKey: b64(user.authKey), device: device.body }, opts);
  return { device, ...parse(LoginResponse, r) };
}

/** Both token calls for an active device: answers the challenge with the device's signature. */
export async function tokenFor(h: Harness, deviceId: string, device: TestDevice): Promise<string> {
  const { challenge } = parse(ChallengeResponse, await h.call('POST', '/v1/auth/token', { deviceId }));
  const signature = b64(await device.sign(loginMessage(deviceId, fromBase64Url(challenge))));
  return parse(TokenResponse, await h.call('POST', '/v1/auth/token', { deviceId, challenge, signature })).accessToken;
}

/**
 * A roster the server takes next for the account of `deviceId` (decision 95). Its MAC is random: the server can't check
 * one, only the version (stored + 1) and the key version.
 */
export async function nextRoster(deviceId: string, vkVersion = 1) {
  const row = await env.DB.prepare('select a.roster_version as v from accounts a join devices d on d.account_id = a.id where d.id = ?').bind(deviceId).first<{ v: number }>();
  return { version: (row?.v ?? 0) + 1, vkVersion, devices: [{ id: deviceId, boxPublicKey: rand(32), signPublicKey: rand(32) }], mac: rand(32) };
}
