// Every value in docs/crypto/test-vectors.json, reproduced with libsodium-wrappers-sumo.
// Hex helpers come from Node's Buffer, not from the code under test.
import { beforeAll, describe, expect, it } from 'vitest';
import V from '../../../docs/crypto/test-vectors.json';
import {
  approvalCode,
  authHash,
  decryptItem,
  deriveDeviceKeys,
  deriveMaster,
  deriveRecoveryKeys,
  emailCodeHash,
  fakeSalt,
  formatApprovalCode,
  formatKeyCheck,
  keyCheck,
  fromBase64Url,
  checkRotationProof,
  makeRoster,
  rosterEncoding,
  rotationProof,
  verifyRoster,
  formatRecoveryKey,
  loadSodium,
  loginMessage,
  normalizeEmail,
  openVaultKey,
  parseRecoveryKey,
  recoveryKeyText,
  signApproval,
  signLoginChallenge,
  signStatus,
  splitMaster,
  statusMessage,
  unwrapDeviceSeed,
  unwrapRecovery,
  verifyApproval,
  verifyLoginChallenge,
  type Sodium,
} from '../src/index';
import {
  encryptItemWithNonce,
  passkeyPrfInput,
  prfKeyFrom,
  unwrapDeviceSeedPrf,
  unwrapRecoveryKeyLocal,
  wrapDeviceSeedPrfWithNonce,
  wrapDeviceSeedWithNonce,
  wrapRecoveryKeyLocalWithNonce,
  wrapRecoveryWithNonce,
} from '../src/crypto';

const b = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const utf8 = (text: string) => new TextEncoder().encode(text);

const item = { id: '5f0c2c3e-6a1b-4d2e-9f00-7a1c2b3d4e5f', kind: 'entry', vkVersion: 1, schema: 1 } as const;

let s: Sodium;
beforeAll(async () => {
  s = await loadSodium();
});

describe('passphrase to keys', () => {
  it('Argon2id master', () => {
    const { argon2id: a } = V;
    const master = deriveMaster(s, a.passphrase, b(a.salt), { opslimit: a.opslimit, memlimit: a.memlimit });
    expect(hex(master)).toBe(a.master);
  });

  it('kek, authKey and auth hash', () => {
    const p = V.passphraseKdf;
    const { kek, authKey } = splitMaster(s, b(p.master));
    expect(hex(kek)).toBe(p.kek.key);
    expect(hex(authKey)).toBe(p.authKey.key);
    expect(hex(authHash(s, authKey))).toBe(p.authHashSha256);
  });
});

describe('items', () => {
  const e = V.itemEncryption;

  it('encrypts to the vector ciphertext', () => {
    const ct = encryptItemWithNonce(s, b(e.vaultKey), item, e.plaintext, b(e.nonce));
    expect(hex(ct)).toBe(e.ciphertext);
  });

  it('decrypts the vector ciphertext', () => {
    expect(decryptItem(s, b(e.vaultKey), item, b(e.nonce), b(e.ciphertext))).toBe(e.plaintext);
  });
});

describe('recovery key', () => {
  const r = V.recoveryKey;

  it('text, display and parsing', () => {
    expect(recoveryKeyText(b(r.bytes))).toBe(r.text);
    expect(formatRecoveryKey(r.text)).toBe(r.display);
    expect(hex(parseRecoveryKey(r.display))).toBe(r.bytes);
    expect(hex(parseRecoveryKey(r.text))).toBe(r.bytes);
  });

  it('recovery master, wrap key, auth key and auth hash', () => {
    const k = deriveRecoveryKeys(s, b(r.bytes), b(r.recoverySalt));
    expect(hex(k.master)).toBe(r.recoveryMaster.value);
    expect(hex(k.wrapKey)).toBe(r.wrapKey.key);
    expect(hex(k.authKey)).toBe(r.authKey.key);
    expect(hex(authHash(s, k.authKey))).toBe(r.recoveryAuthHashSha256);
  });

  it('wraps the vault key as nonce + ciphertext, and unwraps it', () => {
    const wrapped = wrapRecoveryWithNonce(s, b(r.wrapKey.key), b(V.itemEncryption.vaultKey), 1, b(r.wrap.nonce));
    expect(hex(wrapped)).toBe(r.wrap.nonce + r.wrap.ciphertext);
    expect(hex(unwrapRecovery(s, b(r.wrapKey.key), wrapped, 1))).toBe(V.itemEncryption.vaultKey);
  });
});

describe('device keys', () => {
  const d = V.deviceKeys;

  it('X25519 and Ed25519 key pairs from the seed', () => {
    const k = deriveDeviceKeys(s, b(d.deviceSeed));
    expect(hex(k.box.publicKey)).toBe(d.x25519.publicKey);
    expect(hex(k.box.privateKey)).toBe(d.x25519.privateKey);
    expect(hex(k.sign.publicKey)).toBe(d.ed25519.publicKey);
  });

  it('web local wrap of the seed under kek', () => {
    const kek = b(V.passphraseKdf.kek.key);
    const wrapped = wrapDeviceSeedWithNonce(s, kek, b(d.deviceSeed), d.deviceId, b(d.localWrapWeb.nonce));
    expect(hex(wrapped)).toBe(d.localWrapWeb.nonce + d.localWrapWeb.ciphertext);
    expect(hex(unwrapDeviceSeed(s, kek, wrapped, d.deviceId))).toBe(d.deviceSeed);
  });
});

describe('passkey PRF and local recovery key (decisions 38 and 39)', () => {
  it('PRF input, PRF key and the seed wrap under it', () => {
    const p = V.passkeyPrf;
    expect(passkeyPrfInput(V.deviceKeys.deviceId)).toEqual(utf8(p.prfInput));
    const prfKey = prfKeyFrom(s, b(p.prfOutput));
    expect(hex(prfKey)).toBe(p.prfKey.key);
    const wrapped = wrapDeviceSeedPrfWithNonce(s, prfKey, b(V.deviceKeys.deviceSeed), V.deviceKeys.deviceId, b(p.wrap.nonce));
    expect(hex(wrapped)).toBe(p.wrap.nonce + p.wrap.ciphertext);
    expect(hex(unwrapDeviceSeedPrf(s, prfKey, wrapped, V.deviceKeys.deviceId))).toBe(V.deviceKeys.deviceSeed);
  });

  it('recovery key copy under subkey 3 of the device seed', () => {
    const r = V.recoveryKeyLocal;
    const seed = b(V.deviceKeys.deviceSeed);
    const wrapped = wrapRecoveryKeyLocalWithNonce(s, seed, b(V.recoveryKey.bytes), V.deviceKeys.deviceId, b(r.wrap.nonce));
    expect(hex(wrapped)).toBe(r.wrap.nonce + r.wrap.ciphertext);
    expect(hex(unwrapRecoveryKeyLocal(s, seed, wrapped, V.deviceKeys.deviceId))).toBe(V.recoveryKey.bytes);
    expect(hex(s.crypto_kdf_derive_from_key(32, 3, 'tenggoDV', seed))).toBe(r.localKey.key);
  });
});

describe('vault seal', () => {
  it('opens the vector seal to the vault key', () => {
    const k = deriveDeviceKeys(s, b(V.deviceKeys.deviceSeed));
    expect(hex(openVaultKey(s, b(V.vaultSeal.sealed), k.box))).toBe(V.vaultSeal.opensTo);
  });
});

describe('approval code', () => {
  it('is computed from both public keys and the request id', () => {
    const k = deriveDeviceKeys(s, b(V.deviceKeys.deviceSeed));
    const code = approvalCode(s, k.box.publicKey, k.sign.publicKey, V.approvalCode.requestId);
    expect(code).toBe(V.approvalCode.code);
    expect(formatApprovalCode(code)).toBe(V.approvalCode.display);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
  });

  it('key check comes from the vault key, its version and the request id (decision 87)', () => {
    const vaultKey = b(V.itemEncryption.vaultKey);
    const check = keyCheck(s, vaultKey, V.keyCheck.vkVersion, V.keyCheck.requestId);
    expect(check).toBe(V.keyCheck.code);
    expect(formatKeyCheck(check)).toBe(V.keyCheck.display);
    expect(keyCheck(s, vaultKey, V.keyCheck.vkVersion + 1, V.keyCheck.requestId)).not.toBe(check);
    const other = new Uint8Array(vaultKey);
    other[0] = (other[0] ?? 0) ^ 1;
    expect(keyCheck(s, other, V.keyCheck.vkVersion, V.keyCheck.requestId)).not.toBe(check);
  });
});

describe('signatures', () => {
  const keys = () => deriveDeviceKeys(s, b(V.deviceKeys.deviceSeed));

  it('login challenge', () => {
    const l = V.loginSignature;
    expect(loginMessage(l.deviceId, b(l.challenge))).toEqual(utf8(l.message));
    const sig = signLoginChallenge(s, keys().sign.privateKey, l.deviceId, b(l.challenge));
    expect(hex(sig)).toBe(l.signature);
    expect(verifyLoginChallenge(s, keys().sign.publicKey, l.deviceId, b(l.challenge), sig)).toBe(true);
  });

  it('status poll (decision 22)', () => {
    const st = V.statusSignature;
    expect(statusMessage(st.deviceId, st.unixSeconds)).toEqual(utf8(st.message));
    expect(hex(signStatus(s, keys().sign.privateKey, st.deviceId, st.unixSeconds))).toBe(st.signature);
  });

  it('approval', () => {
    const a = V.approvalSignature;
    const sealed = b(V.vaultSeal.sealed);
    const sig = signApproval(s, keys().sign.privateKey, a.requestId, 1, sealed);
    expect(hex(sig)).toBe(a.signature);
    expect(verifyApproval(s, b(a.signerPublicKey), a.requestId, 1, sealed, sig)).toBe(true);
  });
});

describe('server-side secrets', () => {
  const f = V.server.fakeSalt;
  const c = V.server.emailCodeHash;

  it('email normalization', () => {
    expect(normalizeEmail('  Gio@Example.COM \n')).toBe('gio@example.com');
    expect(normalizeEmail('g.i.o+tag@example.com')).toBe('g.i.o+tag@example.com');
  });

  it('fake salt', () => {
    expect(hex(fakeSalt(s, b(f.secret), f.email))).toBe(f.salt);
  });

  it('email code hash', () => {
    expect(hex(emailCodeHash(s, b(c.secret), c.email, c.code))).toBe(c.hash);
  });
});

describe('device roster and rotation proof (§9, §10)', () => {
  const vaultKey = () => b(V.itemEncryption.vaultKey);
  const r = () => ({ version: V.roster.version, vkVersion: V.roster.vkVersion, devices: [...V.roster.devices].reverse() });

  it('makes the roster MAC from the vector, devices sorted by id', () => {
    expect(rosterEncoding(r())).toBe(V.roster.encoding);
    const roster = makeRoster(s, vaultKey(), r());
    expect(roster.devices.map((d) => d.id)).toEqual(V.roster.devices.map((d) => d.id));
    expect(Buffer.from(fromBase64Url(roster.mac)).toString('hex')).toBe(V.roster.mac.value);
    expect(verifyRoster(s, vaultKey(), roster)).toBe(true);
  });

  it('rejects a roster changed anywhere, made under another key, or with a device twice', () => {
    const roster = makeRoster(s, vaultKey(), r());
    const other = vaultKey();
    other[0] = (other[0] ?? 0) ^ 1;
    expect(verifyRoster(s, other, roster)).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, version: roster.version + 1 })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, vkVersion: roster.vkVersion + 1 })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, devices: roster.devices.slice(1) })).toBe(false);
    const [first, second] = roster.devices;
    if (!first || !second) throw new Error('vector');
    expect(verifyRoster(s, vaultKey(), { ...roster, devices: [first, { ...second, boxPublicKey: first.boxPublicKey }] })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, devices: [first, first] })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, mac: 'not-a-mac' })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, version: 1.5 })).toBe(false);
    expect(verifyRoster(s, vaultKey(), { ...roster, vkVersion: '1|v=2' as unknown as number })).toBe(false);
    expect(() => makeRoster(s, vaultKey(), { ...r(), version: 0 })).toThrow();
    // One reading only: an id with a separator, or a key that isn't 32 canonical bytes, is refused both ways.
    const odd = [{ ...first, id: `${first.id}|x` }, second];
    expect(() => makeRoster(s, vaultKey(), { ...r(), devices: odd })).toThrow();
    expect(verifyRoster(s, vaultKey(), { ...roster, devices: odd })).toBe(false);
    expect(() => makeRoster(s, vaultKey(), { ...r(), devices: [{ ...first, signPublicKey: `${first.signPublicKey}
x` }, second] })).toThrow();
    expect(() => makeRoster(s, vaultKey(), { ...r(), devices: [{ ...first, boxPublicKey: first.boxPublicKey.slice(1) }, second] })).toThrow();
  });

  it('makes and checks the rotation proof from the vector', () => {
    const newKey = b(V.rotationProof.newVaultKey);
    const proof = rotationProof(s, vaultKey(), newKey, V.rotationProof.newVkVersion);
    expect(Buffer.from(proof).toString('hex')).toBe(V.rotationProof.proof.value);
    expect(checkRotationProof(s, vaultKey(), newKey, 2, proof)).toBe(true);
    expect(checkRotationProof(s, vaultKey(), newKey, 3, proof)).toBe(false);
    const forged = new Uint8Array(newKey);
    forged[0] = (forged[0] ?? 0) ^ 1;
    expect(checkRotationProof(s, vaultKey(), forged, 2, proof)).toBe(false);
    expect(checkRotationProof(s, forged, newKey, 2, proof)).toBe(false);
    expect(checkRotationProof(s, vaultKey(), newKey, 2, proof.slice(1))).toBe(false);
  });
});
