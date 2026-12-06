import sodium from 'libsodium-wrappers-sumo';

export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/**
 * The libsodium functions Tenggo uses. Web passes libsodium-wrappers-sumo; the iPhone
 * passes react-native-libsodium (milestone 4). Nothing outside packages/core calls these.
 */
export interface Sodium {
  readonly crypto_pwhash_ALG_ARGON2ID13: number;
  crypto_pwhash(len: number, password: Uint8Array, salt: Uint8Array, ops: number, mem: number, alg: number): Uint8Array;
  crypto_kdf_derive_from_key(len: number, id: number, ctx: string, key: Uint8Array): Uint8Array;
  crypto_hash_sha256(message: Uint8Array): Uint8Array;
  crypto_generichash(len: number, message: Uint8Array, key: Uint8Array | null): Uint8Array;
  crypto_auth_hmacsha256(message: Uint8Array, key: Uint8Array): Uint8Array;
  crypto_aead_xchacha20poly1305_ietf_encrypt(
    message: Uint8Array,
    ad: Uint8Array,
    nsec: null,
    nonce: Uint8Array,
    key: Uint8Array,
  ): Uint8Array;
  crypto_aead_xchacha20poly1305_ietf_decrypt(
    nsec: null,
    ciphertext: Uint8Array,
    ad: Uint8Array,
    nonce: Uint8Array,
    key: Uint8Array,
  ): Uint8Array;
  crypto_box_seed_keypair(seed: Uint8Array): KeyPair;
  crypto_sign_seed_keypair(seed: Uint8Array): KeyPair;
  crypto_box_seal(message: Uint8Array, publicKey: Uint8Array): Uint8Array;
  crypto_box_seal_open(ciphertext: Uint8Array, publicKey: Uint8Array, privateKey: Uint8Array): Uint8Array;
  crypto_sign_detached(message: Uint8Array, privateKey: Uint8Array): Uint8Array;
  crypto_sign_verify_detached(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean;
  randombytes_buf(len: number): Uint8Array;
  /** Constant-time comparison. */
  memcmp(a: Uint8Array, b: Uint8Array): boolean;
}

/** The web build: libsodium-wrappers-sumo, pinned to 0.8.4 (the version the test vectors came from). */
export async function loadSodium(): Promise<Sodium> {
  await sodium.ready;
  return sodium;
}
