// Wire schemas: byte lengths, bounds and strictness (decision 20).
import { describe, expect, it } from 'vitest';
import {
  AnswerRequest,
  ChallengeRequest,
  CreateAccountRequest,
  ErrorBody,
  ItemConflict,
  ItemsQuery,
  KdfParamsSchema,
  LoginRequest,
  MAX_ITEM_BYTES,
  PutItemRequest,
  RotateRequest,
  StatusQuery,
  TokenRequest,
  base64UrlNoPad,
} from '../src/index';

const b64 = (n: number, fill = 1) => base64UrlNoPad(new Uint8Array(n).fill(fill));
const kdfParams = { opslimit: 3, memlimit: 64 * 1024 * 1024 };
const device = { platform: 'web', boxPublicKey: b64(32), signPublicKey: b64(32) };
const ITEM_ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const DEVICE_ID = '9b2c6a8e-1f4d-4c3a-9e7b-2d5f8a1c0e3b';

const account = {
  email: '  Gio@Example.com ',
  code: '482913',
  kdfSalt: b64(16),
  kdfParams,
  authHash: b64(32),
  recoverySalt: b64(16),
  recoveryAuthHash: b64(32),
  recoveryWrap: b64(72),
  device: { ...device, vkSeal: b64(80), pushToken: null },
};

describe('wire schemas', () => {
  it('accept a full account creation body and trim the email', () => {
    expect(CreateAccountRequest.parse(account).email).toBe('Gio@Example.com');
  });

  it('check every binary field by its decoded length', () => {
    expect(() => CreateAccountRequest.parse({ ...account, kdfSalt: b64(15) })).toThrow();
    expect(() => CreateAccountRequest.parse({ ...account, recoveryWrap: b64(73) })).toThrow();
    expect(() => CreateAccountRequest.parse({ ...account, device: { ...account.device, vkSeal: b64(79) } })).toThrow();
    expect(() => CreateAccountRequest.parse({ ...account, authHash: `${b64(32)}=` })).toThrow();
  });

  it('reject unknown fields, bad codes and bad emails', () => {
    expect(() => CreateAccountRequest.parse({ ...account, extra: 1 })).toThrow();
    expect(() => CreateAccountRequest.parse({ ...account, code: '48291' })).toThrow();
    for (const email of ['not-an-email', 'recovery:gio@example.com', `${'a'.repeat(250)}@x.io`]) {
      expect(() => LoginRequest.parse({ email, authKey: b64(32), device })).toThrow();
    }
  });

  it('never accept KDF parameters weaker than the defaults', () => {
    expect(KdfParamsSchema.parse(kdfParams)).toEqual(kdfParams);
    expect(() => KdfParamsSchema.parse({ ...kdfParams, opslimit: 2 })).toThrow();
    expect(() => KdfParamsSchema.parse({ ...kdfParams, memlimit: 32 * 1024 * 1024 })).toThrow();
    expect(() => KdfParamsSchema.parse({ ...kdfParams, opslimit: 11 })).toThrow();
  });

  it('take both token calls (decision 21)', () => {
    expect(ChallengeRequest.safeParse({ deviceId: DEVICE_ID }).success).toBe(true);
    const answer = { deviceId: DEVICE_ID, challenge: b64(32), signature: b64(64) };
    expect(AnswerRequest.safeParse(answer).success).toBe(true);
    expect(TokenRequest.safeParse(answer).success).toBe(true);
    expect(TokenRequest.safeParse({ deviceId: DEVICE_ID, challenge: b64(32) }).success).toBe(false);
  });

  it('bound item ciphertext and require UUID v4 item ids', () => {
    const put = { kind: 'entry', vkVersion: 1, nonce: b64(24), ciphertext: b64(100), baseVersion: 0 };
    expect(PutItemRequest.parse(put)).toEqual(put);
    expect(() => PutItemRequest.parse({ ...put, ciphertext: b64(15) })).toThrow();
    expect(() => PutItemRequest.parse({ ...put, ciphertext: b64(MAX_ITEM_BYTES + 1) })).toThrow();
    expect(() => PutItemRequest.parse({ ...put, kind: 'note' })).toThrow();
    const rotate = { authKey: b64(32), vkVersion: 2, items: [{ id: ITEM_ID, nonce: b64(24), ciphertext: b64(40), baseVersion: 3 }], seals: [{ deviceId: DEVICE_ID, vkSeal: b64(80) }], recoverySalt: b64(16), recoveryAuthHash: b64(32), recoveryWrap: b64(72), roster: { version: 2, vkVersion: 2, devices: [{ id: DEVICE_ID, boxPublicKey: b64(32), signPublicKey: b64(32) }], mac: b64(32) }, rotationProof: b64(32) };
    expect(RotateRequest.safeParse({ ...rotate, recoveryAuthHash: undefined }).success).toBe(false);
    expect(RotateRequest.safeParse({ ...rotate, authKey: undefined }).success).toBe(false);
    expect(RotateRequest.safeParse({ ...rotate, rotationProof: undefined }).success).toBe(false);
    expect(RotateRequest.safeParse(rotate).success).toBe(true);
    expect(RotateRequest.safeParse({ ...rotate, items: [{ ...rotate.items[0], id: 'b1f4' }] }).success).toBe(false);
    expect(RotateRequest.safeParse({ ...rotate, seals: [] }).success).toBe(false);
    // Decision 93: at most 50 seals and 20,000 items.
    expect(RotateRequest.safeParse({ ...rotate, seals: Array.from({ length: 51 }, () => rotate.seals[0]) }).success).toBe(false);
    expect(RotateRequest.safeParse({ ...rotate, items: Array.from({ length: 20_001 }, () => rotate.items[0]) }).success).toBe(false);
  });

  it('coerce query strings', () => {
    expect(ItemsQuery.parse({ since: '12' })).toEqual({ since: 12 });
    expect(() => ItemsQuery.parse({ since: '-1' })).toThrow();
    expect(StatusQuery.parse({ t: '1796032800', sig: b64(64) }).t).toBe(1796032800);
  });

  it('error bodies', () => {
    expect(ErrorBody.parse({ error: 'rate_limited', retryAfter: 60 })).toEqual({ error: 'rate_limited', retryAfter: 60 });
    expect(() => ErrorBody.parse({ error: 'teapot' })).toThrow();
    expect(ItemConflict.parse({ error: 'conflict', current: null })).toEqual({ error: 'conflict', current: null });
  });
});
