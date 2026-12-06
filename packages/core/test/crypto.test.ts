// Tamper tests, recovery key parsing, and round trips beyond the fixed vectors.
import { beforeAll, describe, expect, it } from 'vitest';
import V from '../../../docs/crypto/test-vectors.json';
import {
  DecryptionError,
  InvalidRecoveryKeyError,
  approvalCode,
  authHash,
  base64UrlNoPad,
  decryptItem,
  deriveDeviceKeys,
  deriveMaster,
  derivePassphraseKeys,
  encryptItem,
  fromHex,
  generateDeviceSeed,
  generateRecoveryKey,
  generateVaultKey,
  loadSodium,
  openVaultKey,
  parseRecoveryKey,
  recoveryKeyText,
  sealVaultKey,
  signApproval,
  signLoginChallenge,
  toHex,
  unwrapDeviceSeed,
  unwrapRecovery,
  verifyApproval,
  verifyAuthHash,
  verifyLoginChallenge,
  unwrapDeviceSeedPrf,
  unwrapRecoveryKeyLocal,
  wrapDeviceSeed,
  wrapDeviceSeedPrf,
  wrapRecovery,
  wrapRecoveryKeyLocal,
  type ItemMeta,
  type Sodium,
} from '../src/index';

const b = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const flip = (bytes: Uint8Array, i: number) => {
  const out = bytes.slice();
  out[i] = (out[i] ?? 0) ^ 0x01;
  return out;
};

const e = V.itemEncryption;
const meta: ItemMeta = { id: '5f0c2c3e-6a1b-4d2e-9f00-7a1c2b3d4e5f', kind: 'entry', vkVersion: 1, schema: 1 };

let s: Sodium;
beforeAll(async () => {
  s = await loadSodium();
});

describe('item tamper tests', () => {
  const decrypt = (m: ItemMeta, nonce: Uint8Array, ct: Uint8Array) => () => decryptItem(s, b(e.vaultKey), m, nonce, ct);

  it('a changed byte in the AAD fails', () => {
    expect(decrypt({ ...meta, id: meta.id.replace('5f0c', '5f0d') }, b(e.nonce), b(e.ciphertext))).toThrow(DecryptionError);
    expect(decrypt({ ...meta, kind: 'day_off' }, b(e.nonce), b(e.ciphertext))).toThrow(DecryptionError);
    expect(decrypt({ ...meta, schema: 2 }, b(e.nonce), b(e.ciphertext))).toThrow(DecryptionError);
  });

  it('a wrong vkVersion in the AAD fails', () => {
    expect(decrypt({ ...meta, vkVersion: 2 }, b(e.nonce), b(e.ciphertext))).toThrow(DecryptionError);
  });

  it('a changed byte in the nonce fails', () => {
    for (const i of [0, 12, 23]) expect(decrypt(meta, flip(b(e.nonce), i), b(e.ciphertext))).toThrow(DecryptionError);
  });

  it('a changed byte in the ciphertext or tag fails', () => {
    const ct = b(e.ciphertext);
    for (const i of [0, ct.length >> 1, ct.length - 1]) expect(decrypt(meta, b(e.nonce), flip(ct, i))).toThrow(DecryptionError);
  });

  it('a short nonce fails as a decryption error', () => {
    expect(decrypt(meta, b(e.nonce).subarray(0, 12), b(e.ciphertext))).toThrow(DecryptionError);
  });

  it('round-trips with a fresh nonce on every write', () => {
    const key = generateVaultKey(s);
    const one = encryptItem(s, key, meta, 'Same text');
    const two = encryptItem(s, key, meta, 'Same text');
    expect(toHex(one.nonce)).not.toBe(toHex(two.nonce));
    expect(decryptItem(s, key, meta, one.nonce, one.ciphertext)).toBe('Same text');
  });

  it('rejects plaintext that is not valid UTF-8', () => {
    const key = generateVaultKey(s);
    const nonce = s.randombytes_buf(24);
    const ad = new TextEncoder().encode(`tenggo/item/v1|${meta.id}|entry|1|1`);
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(new Uint8Array([0xff, 0xfe]), ad, null, nonce, key);
    expect(() => decryptItem(s, key, meta, nonce, ct)).toThrow(DecryptionError);
  });
});

describe('recovery key parser', () => {
  const r = V.recoveryKey;

  it('accepts lowercase, spaces and missing dashes', () => {
    for (const input of [r.text.toLowerCase(), r.display.toLowerCase(), '7a8n r1ze 88cv gv85 ycn8 rwem', ` ${r.text}\n`]) {
      expect(toHex(parseRecoveryKey(input))).toBe(r.bytes);
    }
  });

  it('maps O to 0 and I, L to 1', () => {
    expect(toHex(parseRecoveryKey(r.display.replace('1', 'I')))).toBe(r.bytes);
    expect(toHex(parseRecoveryKey(r.display.replace('1', 'l')))).toBe(r.bytes);
    expect(toHex(parseRecoveryKey('OOOO-oooo-0000-OOOO-oooo-0000'))).toBe('00'.repeat(15));
  });

  it('rejects 23 or 25 characters', () => {
    expect(() => parseRecoveryKey(r.text.slice(0, 23))).toThrow(InvalidRecoveryKeyError);
    expect(() => parseRecoveryKey(r.text + '0')).toThrow(InvalidRecoveryKeyError);
    expect(() => parseRecoveryKey('')).toThrow(InvalidRecoveryKeyError);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => parseRecoveryKey('U' + r.text.slice(1))).toThrow(InvalidRecoveryKeyError);
    expect(() => parseRecoveryKey('*' + r.text.slice(1))).toThrow(InvalidRecoveryKeyError);
  });

  it('round-trips random keys', () => {
    for (let i = 0; i < 200; i++) {
      const key = generateRecoveryKey(s);
      expect(key.length).toBe(15);
      const text = recoveryKeyText(key);
      expect(text).toMatch(/^[0-9A-HJKMNP-TV-Z]{24}$/);
      expect(toHex(parseRecoveryKey(text))).toBe(toHex(key));
    }
  });

  it('only encodes 15-byte keys', () => {
    expect(() => recoveryKeyText(new Uint8Array(16))).toThrow(RangeError);
  });
});

describe('wraps and seals', () => {
  it('recovery wrap is bound to vkVersion and the key', () => {
    const wrapKey = generateVaultKey(s);
    const vaultKey = generateVaultKey(s);
    const wrapped = wrapRecovery(s, wrapKey, vaultKey, 3);
    expect(toHex(unwrapRecovery(s, wrapKey, wrapped, 3))).toBe(toHex(vaultKey));
    expect(() => unwrapRecovery(s, wrapKey, wrapped, 2)).toThrow(DecryptionError);
    expect(() => unwrapRecovery(s, generateVaultKey(s), wrapped, 3)).toThrow(DecryptionError);
    expect(() => unwrapRecovery(s, wrapKey, wrapped.subarray(0, 39), 3)).toThrow(DecryptionError);
  });

  it('device wrap is bound to the device id', () => {
    const kek = generateVaultKey(s);
    const seed = generateDeviceSeed(s);
    const wrapped = wrapDeviceSeed(s, kek, seed, 'd-1');
    expect(toHex(unwrapDeviceSeed(s, kek, wrapped, 'd-1'))).toBe(toHex(seed));
    expect(() => unwrapDeviceSeed(s, kek, wrapped, 'd-2')).toThrow(DecryptionError);
  });

  it('the passphrase wrap and the passkey wrap of a seed cannot stand in for each other', () => {
    const key = generateVaultKey(s);
    const seed = generateDeviceSeed(s);
    expect(() => unwrapDeviceSeedPrf(s, key, wrapDeviceSeed(s, key, seed, 'd-1'), 'd-1')).toThrow(DecryptionError);
    expect(() => unwrapDeviceSeed(s, key, wrapDeviceSeedPrf(s, key, seed, 'd-1'), 'd-1')).toThrow(DecryptionError);
    expect(toHex(unwrapDeviceSeedPrf(s, key, wrapDeviceSeedPrf(s, key, seed, 'd-1'), 'd-1'))).toBe(toHex(seed));
  });

  it('the local recovery key copy belongs to one device seed and id, and holds 15 bytes', () => {
    const seed = generateDeviceSeed(s);
    const key = generateRecoveryKey(s);
    const wrapped = wrapRecoveryKeyLocal(s, seed, key, 'd-1');
    expect(toHex(unwrapRecoveryKeyLocal(s, seed, wrapped, 'd-1'))).toBe(toHex(key));
    expect(() => unwrapRecoveryKeyLocal(s, seed, wrapped, 'd-2')).toThrow(DecryptionError);
    expect(() => unwrapRecoveryKeyLocal(s, generateDeviceSeed(s), wrapped, 'd-1')).toThrow(DecryptionError);
    expect(() => wrapRecoveryKeyLocal(s, seed, new Uint8Array(16), 'd-1')).toThrow(RangeError);
  });

  it('a seal opens only with the recipient key pair', () => {
    const vaultKey = generateVaultKey(s);
    const mine = deriveDeviceKeys(s, generateDeviceSeed(s));
    const other = deriveDeviceKeys(s, generateDeviceSeed(s));
    const sealed = sealVaultKey(s, vaultKey, mine.box.publicKey);
    expect(toHex(openVaultKey(s, sealed, mine.box))).toBe(toHex(vaultKey));
    expect(() => openVaultKey(s, sealed, other.box)).toThrow(DecryptionError);
  });
});

describe('signatures and checks', () => {
  const keys = () => deriveDeviceKeys(s, b(V.deviceKeys.deviceSeed));
  const challenge = b(V.loginSignature.challenge);

  it('a login signature fails for another challenge, device or key', () => {
    const sig = signLoginChallenge(s, keys().sign.privateKey, 'd-0001', challenge);
    expect(verifyLoginChallenge(s, keys().sign.publicKey, 'd-0001', flip(challenge, 0), sig)).toBe(false);
    expect(verifyLoginChallenge(s, keys().sign.publicKey, 'd-0002', challenge, sig)).toBe(false);
    const other = deriveDeviceKeys(s, generateDeviceSeed(s));
    expect(verifyLoginChallenge(s, other.sign.publicKey, 'd-0001', challenge, sig)).toBe(false);
    expect(verifyLoginChallenge(s, keys().sign.publicKey, 'd-0001', challenge, sig.subarray(0, 10))).toBe(false);
  });

  it('an approval signature fails when the seal or vkVersion changes', () => {
    const sealed = b(V.vaultSeal.sealed);
    const sig = signApproval(s, keys().sign.privateKey, 'req-7f3a', 1, sealed);
    expect(verifyApproval(s, keys().sign.publicKey, 'req-7f3a', 1, flip(sealed, 5), sig)).toBe(false);
    expect(verifyApproval(s, keys().sign.publicKey, 'req-7f3a', 2, sealed, sig)).toBe(false);
  });

  it('a swapped public key gives a different approval code', () => {
    const real = keys();
    const swapped = deriveDeviceKeys(s, generateDeviceSeed(s));
    const code = approvalCode(s, real.box.publicKey, real.sign.publicKey, 'req-7f3a');
    expect(approvalCode(s, swapped.box.publicKey, real.sign.publicKey, 'req-7f3a')).not.toBe(code);
    expect(approvalCode(s, real.box.publicKey, real.sign.publicKey, 'req-7f3b')).not.toBe(code);
  });

  it('auth hash check is exact', () => {
    const authKey = b(V.passphraseKdf.authKey.key);
    const stored = b(V.passphraseKdf.authHashSha256);
    expect(verifyAuthHash(s, authKey, stored)).toBe(true);
    expect(verifyAuthHash(s, flip(authKey, 0), stored)).toBe(false);
    expect(verifyAuthHash(s, authKey, stored.subarray(0, 31))).toBe(false);
  });

  it('normalizes the passphrase to NFC before Argon2id', () => {
    const cheap = { opslimit: 1, memlimit: 8192 };
    const salt = b(V.argon2id.salt);
    const composed = 'café au lait 2026';
    const decomposed = 'café au lait 2026';
    expect(composed).not.toBe(decomposed);
    expect(toHex(deriveMaster(s, decomposed, salt, cheap))).toBe(toHex(deriveMaster(s, composed, salt, cheap)));
    expect(toHex(deriveMaster(s, 'cafe au lait 2026', salt, cheap))).not.toBe(toHex(deriveMaster(s, composed, salt, cheap)));
  });

  it('derivePassphraseKeys uses the default Argon2id parameters', () => {
    const { kek, authKey } = derivePassphraseKeys(s, V.argon2id.passphrase, b(V.argon2id.salt));
    expect(toHex(kek)).toBe(V.passphraseKdf.kek.key);
    expect(toHex(authHash(s, authKey))).toBe(V.passphraseKdf.authHashSha256);
  });
});

describe('byte helpers', () => {
  it('hex round-trips and rejects bad input', () => {
    expect(toHex(fromHex('00ff10Ab'))).toBe('00ff10ab');
    expect(() => fromHex('abc')).toThrow(RangeError);
    expect(() => fromHex('zz')).toThrow(RangeError);
  });

  it('base64url without padding', () => {
    const enc = (t: string) => base64UrlNoPad(new TextEncoder().encode(t));
    expect([enc(''), enc('f'), enc('fo'), enc('foo'), enc('foob')]).toEqual(['', 'Zg', 'Zm8', 'Zm9v', 'Zm9vYg']);
    expect(base64UrlNoPad(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
  });
});
