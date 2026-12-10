// Every rule here is pinned by docs/crypto/crypto-spec.md (v1). Section numbers match it.
import { base64UrlNoPad, concatBytes, fromBase64Url, utf8 } from './bytes';
import type { KeyPair, Sodium } from './sodium';

const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;

export class DecryptionError extends Error {
  constructor() {
    super('Decryption failed');
    this.name = 'DecryptionError';
  }
}

function aeadEncrypt(s: Sodium, key: Uint8Array, nonce: Uint8Array, aad: string, plaintext: Uint8Array): Uint8Array {
  return s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, utf8(aad), null, nonce, key);
}

function aeadDecrypt(s: Sodium, key: Uint8Array, nonce: Uint8Array, aad: string, ciphertext: Uint8Array): Uint8Array {
  try {
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, utf8(aad), nonce, key);
  } catch {
    throw new DecryptionError();
  }
}

/** Stored wraps are nonce + ciphertext. */
const wrapWithNonce = (s: Sodium, key: Uint8Array, nonce: Uint8Array, aad: string, plaintext: Uint8Array) =>
  concatBytes(nonce, aeadEncrypt(s, key, nonce, aad, plaintext));

function unwrap(s: Sodium, key: Uint8Array, wrapped: Uint8Array, aad: string): Uint8Array {
  if (wrapped.length < NONCE_BYTES + TAG_BYTES) throw new DecryptionError();
  return aeadDecrypt(s, key, wrapped.subarray(0, NONCE_BYTES), aad, wrapped.subarray(NONCE_BYTES));
}

// 1. Passphrase to keys

export interface KdfParams {
  opslimit: number;
  memlimit: number;
}

export const DEFAULT_KDF_PARAMS: KdfParams = { opslimit: 3, memlimit: 64 * 1024 * 1024 };

/** Argon2id13 over the UTF-8 bytes of the NFC-normalized passphrase, so every keyboard gives the same key. */
export function deriveMaster(s: Sodium, passphrase: string, salt: Uint8Array, params: KdfParams = DEFAULT_KDF_PARAMS) {
  const bytes = utf8(passphrase.normalize('NFC'));
  try {
    return s.crypto_pwhash(KEY_BYTES, bytes, salt, params.opslimit, params.memlimit, s.crypto_pwhash_ALG_ARGON2ID13);
  } finally {
    bytes.fill(0);
  }
}

/** `kek` never leaves the device; `authKey` is sent at login. */
export const splitMaster = (s: Sodium, master: Uint8Array) => ({
  kek: s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'tenggoPW', master),
  authKey: s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'tenggoPW', master),
});

export function derivePassphraseKeys(s: Sodium, passphrase: string, salt: Uint8Array, params?: KdfParams) {
  const master = deriveMaster(s, passphrase, salt, params);
  try {
    return splitMaster(s, master);
  } finally {
    master.fill(0);
  }
}

/** SHA-256 of an auth key: what the server stores for `authKey` and the recovery auth key. */
export const authHash = (s: Sodium, authKey: Uint8Array) => s.crypto_hash_sha256(authKey);

/** Server check, in constant time. */
export const verifyAuthHash = (s: Sodium, authKey: Uint8Array, storedHash: Uint8Array) =>
  storedHash.length === KEY_BYTES && s.memcmp(authHash(s, authKey), storedHash);

// 2. Items

export type ItemKind = 'entry' | 'app_list' | 'day_off';

export interface ItemMeta {
  id: string;
  kind: ItemKind;
  vkVersion: number;
  schema: number;
}

export const itemAad = (m: ItemMeta) => `tenggo/item/v1|${m.id}|${m.kind}|${m.vkVersion}|${m.schema}`;

export const generateVaultKey = (s: Sodium) => s.randombytes_buf(KEY_BYTES);

/** Fixed nonce for the test vectors only. App code calls `encryptItem`, which draws a fresh nonce. */
export const encryptItemWithNonce = (s: Sodium, vaultKey: Uint8Array, meta: ItemMeta, plaintext: string, nonce: Uint8Array) =>
  aeadEncrypt(s, vaultKey, nonce, itemAad(meta), utf8(plaintext));

export function encryptItem(s: Sodium, vaultKey: Uint8Array, meta: ItemMeta, plaintext: string) {
  const nonce = s.randombytes_buf(NONCE_BYTES);
  return { nonce, ciphertext: encryptItemWithNonce(s, vaultKey, meta, plaintext, nonce) };
}

/** Throws `DecryptionError` on any tampering. Callers skip the item; they never show it as empty. */
export function decryptItem(s: Sodium, vaultKey: Uint8Array, meta: ItemMeta, nonce: Uint8Array, ciphertext: Uint8Array) {
  const plain = aeadDecrypt(s, vaultKey, nonce, itemAad(meta), ciphertext);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(plain);
  } catch {
    throw new DecryptionError();
  }
}

// 3. Recovery key

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_BYTES = 15;
const RECOVERY_CHARS = 24;

export class InvalidRecoveryKeyError extends Error {
  constructor() {
    super('Invalid recovery key');
    this.name = 'InvalidRecoveryKeyError';
  }
}

export const generateRecoveryKey = (s: Sodium) => s.randombytes_buf(RECOVERY_BYTES);

/** 15 bytes to 24 Crockford base32 characters, big-endian bit order. */
export function recoveryKeyText(bytes: Uint8Array): string {
  if (bytes.length !== RECOVERY_BYTES) throw new RangeError('A recovery key is 15 bytes');
  let out = '';
  let bits = 0;
  let value = 0;
  for (const x of bytes) {
    value = ((value << 8) | x) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  return out; // 120 bits divide evenly into 24 characters
}

/** `7A8NR1ZE...` to `7A8N-R1ZE-...`: 6 groups of 4. */
export const formatRecoveryKey = (text: string) =>
  Array.from({ length: Math.ceil(text.length / 4) }, (_, i) => text.slice(i * 4, i * 4 + 4)).join('-');

/** Uppercase, drop spaces and dashes, map O to 0 and I, L to 1, decode. Anything but 24 valid characters is rejected. */
export function parseRecoveryKey(input: string): Uint8Array {
  const text = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (text.length !== RECOVERY_CHARS) throw new InvalidRecoveryKeyError();
  const out = new Uint8Array(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let n = 0;
  for (const ch of text) {
    const digit = CROCKFORD.indexOf(ch);
    if (digit < 0) throw new InvalidRecoveryKeyError();
    value = ((value << 5) | digit) & 0x1fff;
    bits += 5;
    if (bits >= 8) {
      out[n++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  return out;
}

export function deriveRecoveryKeys(s: Sodium, recoveryKey: Uint8Array, recoverySalt: Uint8Array) {
  const master = s.crypto_generichash(KEY_BYTES, recoveryKey, recoverySalt);
  return {
    master,
    wrapKey: s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'tenggoRK', master),
    authKey: s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'tenggoRK', master),
  };
}

const recoveryWrapAad = (vkVersion: number) => `tenggo/recovery-wrap/v1|vk=${vkVersion}`;

/** Fixed nonce for the test vectors only. */
export const wrapRecoveryWithNonce = (s: Sodium, wrapKey: Uint8Array, vaultKey: Uint8Array, vkVersion: number, nonce: Uint8Array) =>
  wrapWithNonce(s, wrapKey, nonce, recoveryWrapAad(vkVersion), vaultKey);

export const wrapRecovery = (s: Sodium, wrapKey: Uint8Array, vaultKey: Uint8Array, vkVersion: number) =>
  wrapRecoveryWithNonce(s, wrapKey, vaultKey, vkVersion, s.randombytes_buf(NONCE_BYTES));

export const unwrapRecovery = (s: Sodium, wrapKey: Uint8Array, wrapped: Uint8Array, vkVersion: number) =>
  unwrap(s, wrapKey, wrapped, recoveryWrapAad(vkVersion));

// 4. Device keys

export interface DeviceKeys {
  /** X25519, receives the sealed vault key. */
  box: KeyPair;
  /** Ed25519, signs login challenges and approvals. */
  sign: KeyPair;
}

export const generateDeviceSeed = (s: Sodium) => s.randombytes_buf(KEY_BYTES);

export function deriveDeviceKeys(s: Sodium, seed: Uint8Array): DeviceKeys {
  const box = s.crypto_box_seed_keypair(s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'tenggoDV', seed));
  const sign = s.crypto_sign_seed_keypair(s.crypto_kdf_derive_from_key(KEY_BYTES, 2, 'tenggoDV', seed));
  return {
    box: { publicKey: box.publicKey, privateKey: box.privateKey },
    sign: { publicKey: sign.publicKey, privateKey: sign.privateKey },
  };
}

const deviceWrapAad = (deviceId: string) => `tenggo/device-wrap/v1|${deviceId}`;

/** Fixed nonce for the test vectors only. */
export const wrapDeviceSeedWithNonce = (s: Sodium, key: Uint8Array, seed: Uint8Array, deviceId: string, nonce: Uint8Array) =>
  wrapWithNonce(s, key, nonce, deviceWrapAad(deviceId), seed);

/** Web only: the seed in IndexedDB, wrapped under `kek`. */
export const wrapDeviceSeed = (s: Sodium, key: Uint8Array, seed: Uint8Array, deviceId: string) =>
  wrapDeviceSeedWithNonce(s, key, seed, deviceId, s.randombytes_buf(NONCE_BYTES));

export const unwrapDeviceSeed = (s: Sodium, key: Uint8Array, wrapped: Uint8Array, deviceId: string) =>
  unwrap(s, key, wrapped, deviceWrapAad(deviceId));

// Passkey PRF on web (decision 38): a second, optional wrap of the device seed.

/** What the browser passes to the WebAuthn PRF extension for this device. */
export const passkeyPrfInput = (deviceId: string) => utf8(`tenggo/passkey-prf/v1|${deviceId}`);

/** The PRF output is never used as a key directly. */
export const prfKeyFrom = (s: Sodium, prfOutput: Uint8Array) => s.crypto_kdf_derive_from_key(KEY_BYTES, 1, 'tenggoPK', prfOutput);

const prfWrapAad = (deviceId: string) => `tenggo/device-wrap-prf/v1|${deviceId}`;

/** Fixed nonce for the test vectors only. */
export const wrapDeviceSeedPrfWithNonce = (s: Sodium, prfKey: Uint8Array, seed: Uint8Array, deviceId: string, nonce: Uint8Array) =>
  wrapWithNonce(s, prfKey, nonce, prfWrapAad(deviceId), seed);

export const wrapDeviceSeedPrf = (s: Sodium, prfKey: Uint8Array, seed: Uint8Array, deviceId: string) =>
  wrapDeviceSeedPrfWithNonce(s, prfKey, seed, deviceId, s.randombytes_buf(NONCE_BYTES));

export const unwrapDeviceSeedPrf = (s: Sodium, prfKey: Uint8Array, wrapped: Uint8Array, deviceId: string) =>
  unwrap(s, prfKey, wrapped, prfWrapAad(deviceId));

// The recovery key copy on the setup browser (decision 39), under subkey id 3 of the device seed.

const localRecoveryKey = (s: Sodium, seed: Uint8Array) => s.crypto_kdf_derive_from_key(KEY_BYTES, 3, 'tenggoDV', seed);
const localRecoveryAad = (deviceId: string) => `tenggo/recovery-key-local/v1|${deviceId}`;

/** Fixed nonce for the test vectors only. */
export function wrapRecoveryKeyLocalWithNonce(s: Sodium, seed: Uint8Array, recoveryKey: Uint8Array, deviceId: string, nonce: Uint8Array) {
  if (recoveryKey.length !== RECOVERY_BYTES) throw new RangeError('A recovery key is 15 bytes');
  return wrapWithNonce(s, localRecoveryKey(s, seed), nonce, localRecoveryAad(deviceId), recoveryKey);
}

export const wrapRecoveryKeyLocal = (s: Sodium, seed: Uint8Array, recoveryKey: Uint8Array, deviceId: string) =>
  wrapRecoveryKeyLocalWithNonce(s, seed, recoveryKey, deviceId, s.randombytes_buf(NONCE_BYTES));

export const unwrapRecoveryKeyLocal = (s: Sodium, seed: Uint8Array, wrapped: Uint8Array, deviceId: string) =>
  unwrap(s, localRecoveryKey(s, seed), wrapped, localRecoveryAad(deviceId));

// 5. Vault key to a device

export const sealVaultKey = (s: Sodium, vaultKey: Uint8Array, boxPublicKey: Uint8Array) =>
  s.crypto_box_seal(vaultKey, boxPublicKey);

export function openVaultKey(s: Sodium, sealed: Uint8Array, box: KeyPair): Uint8Array {
  try {
    return s.crypto_box_seal_open(sealed, box.publicKey, box.privateKey);
  } catch {
    throw new DecryptionError();
  }
}

// 6. Approval code

/**
 * Approval code v2 (crypto-spec §6, decision 86): 60 bits as 12 Crockford base32 characters, computed by both devices
 * from the new device's public keys and the request id, never from a code the server sends.
 */
export function approvalCode(s: Sodium, boxPublicKey: Uint8Array, signPublicKey: Uint8Array, requestId: string): string {
  const hash = s.crypto_generichash(KEY_BYTES, concatBytes(utf8('tenggo/approval-code/v2|'), boxPublicKey, signPublicKey, utf8(requestId)), null);
  let out = '';
  let bits = 0;
  let value = 0;
  for (const x of hash) {
    value = ((value << 8) | x) & 0xffff;
    bits += 8;
    while (bits >= 5 && out.length < 12) {
      out += CROCKFORD.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    if (out.length === 12) break;
  }
  return out;
}

/** `YJEQPDYWDCW1` to `YJEQ-PDYW-DCW1`. */
export const formatApprovalCode = (code: string) => code.match(/.{1,4}/g)?.join('-') ?? code;

/**
 * Key check (crypto-spec §6a, decision 87): six digits from the vault key, its version and the request id. The
 * approver computes it from the key it sealed, the new device from the key it opened.
 */
export function keyCheck(s: Sodium, vaultKey: Uint8Array, vkVersion: number, requestId: string): string {
  const hash = s.crypto_generichash(KEY_BYTES, concatBytes(utf8('tenggo/key-check/v1|'), vaultKey, utf8(`|${vkVersion}|${requestId}`)), null);
  const n = new DataView(hash.buffer, hash.byteOffset, 4).getUint32(0, false);
  return String(n % 1_000_000).padStart(6, '0');
}

export const formatKeyCheck = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

// 9. Device roster and 10. rotation proof (decision 95): keyed BLAKE2b under subkeys of the vault key, so only the
// vault key's holders can make them and a server can't add a device or hand out a key of its own.

/** A trusted device; keys are base64url without padding. */
export interface RosterDevice {
  id: string;
  boxPublicKey: string;
  signPublicKey: string;
}

export interface Roster {
  version: number;
  vkVersion: number;
  devices: RosterDevice[];
  /** base64url, no padding. */
  mac: string;
}

const byId = (a: RosterDevice, b: RosterDevice) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isKey = (k: string) => {
  try {
    const raw = fromBase64Url(k);
    return raw.length === KEY_BYTES && base64UrlNoPad(raw) === k;
  } catch {
    return false;
  }
};

/** Keeps the encoding unambiguous: whole-number versions, plain ids, canonical 32-byte keys, no device twice (crypto-spec §9). */
const wellFormed = ({ version, vkVersion, devices }: Omit<Roster, 'mac'>) =>
  [version, vkVersion].every((n) => Number.isSafeInteger(n) && n >= 1) &&
  devices.every((d) => /^[A-Za-z0-9_-]{1,64}$/.test(d.id) && isKey(d.boxPublicKey) && isKey(d.signPublicKey)) && new Set(devices.map((d) => d.id)).size === devices.length;

function vaultSubkeyHash(s: Sodium, vaultKey: Uint8Array, id: 1 | 2, message: Uint8Array): Uint8Array {
  const key = s.crypto_kdf_derive_from_key(KEY_BYTES, id, 'tenggoVK', vaultKey);
  try {
    return s.crypto_generichash(KEY_BYTES, message, key);
  } finally {
    key.fill(0);
  }
}

/** crypto-spec §9: the bytes the MAC covers. Devices sorted by id. */
export const rosterEncoding = (r: Omit<Roster, 'mac'>) =>
  `tenggo/roster/v1|vk=${r.vkVersion}|v=${r.version}` + [...r.devices].sort(byId).map((d) => `
${d.id}|${d.boxPublicKey}|${d.signPublicKey}`).join('');

const rosterMac = (s: Sodium, vaultKey: Uint8Array, r: Omit<Roster, 'mac'>) => vaultSubkeyHash(s, vaultKey, 1, utf8(rosterEncoding(r)));

export function makeRoster(s: Sodium, vaultKey: Uint8Array, r: Omit<Roster, 'mac'>): Roster {
  if (!wellFormed(r)) throw new Error('Malformed roster');
  const devices = [...r.devices].sort(byId);
  return { version: r.version, vkVersion: r.vkVersion, devices, mac: base64UrlNoPad(rosterMac(s, vaultKey, { ...r, devices })) };
}

/** True only for a well-formed roster made under this vault key. */
export function verifyRoster(s: Sodium, vaultKey: Uint8Array, r: Roster): boolean {
  if (!wellFormed(r)) return false;
  try {
    const mac = fromBase64Url(r.mac);
    return mac.length === KEY_BYTES && s.memcmp(mac, rosterMac(s, vaultKey, r));
  } catch {
    return false;
  }
}

/** crypto-spec §10, made with the old vault key. */
export const rotationProof = (s: Sodium, oldVaultKey: Uint8Array, newVaultKey: Uint8Array, newVkVersion: number) =>
  vaultSubkeyHash(s, oldVaultKey, 2, concatBytes(utf8(`tenggo/rotation/v1|vk=${newVkVersion}|`), s.crypto_generichash(KEY_BYTES, newVaultKey, null)));

export const checkRotationProof = (s: Sodium, oldVaultKey: Uint8Array, newVaultKey: Uint8Array, newVkVersion: number, proof: Uint8Array) =>
  proof.length === KEY_BYTES && s.memcmp(proof, rotationProof(s, oldVaultKey, newVaultKey, newVkVersion));

// 7. Signatures

function verify(s: Sodium, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return s.crypto_sign_verify_detached(signature, message, publicKey);
  } catch {
    return false;
  }
}

export const loginMessage = (deviceId: string, challenge: Uint8Array) =>
  utf8(`tenggo/login/v1|${deviceId}|${base64UrlNoPad(challenge)}`);

export const signLoginChallenge = (s: Sodium, signPrivateKey: Uint8Array, deviceId: string, challenge: Uint8Array) =>
  s.crypto_sign_detached(loginMessage(deviceId, challenge), signPrivateKey);

export const verifyLoginChallenge = (
  s: Sodium,
  signPublicKey: Uint8Array,
  deviceId: string,
  challenge: Uint8Array,
  signature: Uint8Array,
) => verify(s, signPublicKey, loginMessage(deviceId, challenge), signature);

export const approvalMessage = (requestId: string, vkVersion: number, sealed: Uint8Array) =>
  concatBytes(utf8(`tenggo/approve/v1|${requestId}|vk=${vkVersion}|`), sealed);

export const signApproval = (s: Sodium, signPrivateKey: Uint8Array, requestId: string, vkVersion: number, sealed: Uint8Array) =>
  s.crypto_sign_detached(approvalMessage(requestId, vkVersion, sealed), signPrivateKey);

export const verifyApproval = (
  s: Sodium,
  signPublicKey: Uint8Array,
  requestId: string,
  vkVersion: number,
  sealed: Uint8Array,
  signature: Uint8Array,
) => verify(s, signPublicKey, approvalMessage(requestId, vkVersion, sealed), signature);

/** Decision 22: a pending device polls its status with this signed message. */
export const statusMessage = (deviceId: string, unixSeconds: number) => utf8(`tenggo/status/v1|${deviceId}|${unixSeconds}`);

export const signStatus = (s: Sodium, signPrivateKey: Uint8Array, deviceId: string, unixSeconds: number) =>
  s.crypto_sign_detached(statusMessage(deviceId, unixSeconds), signPrivateKey);

// 8. Server-side secrets

/** Trim, then lowercase. No dot or plus stripping. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Stable fake salt for unknown emails at prelogin. */
export const fakeSalt = (s: Sodium, secret: Uint8Array, emailNorm: string) =>
  s.crypto_auth_hmacsha256(utf8(emailNorm), secret).slice(0, 16);

/** What the server stores for an email code: never the code itself. */
export const emailCodeHash = (s: Sodium, secret: Uint8Array, emailNorm: string, code: string) =>
  s.crypto_auth_hmacsha256(utf8(`${emailNorm}:${code}`), secret);
