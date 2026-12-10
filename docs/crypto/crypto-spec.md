# Tenggo crypto spec, v1

This pins down every byte the architecture spec leaves open: KDF contexts, AAD strings, encodings and the approval code. `packages/core` implements exactly this, on iPhone and web, and `test-vectors.json` proves it. If code and this file disagree, the code is wrong.

All primitives are libsodium (`libsodium-wrappers-sumo` on web, `react-native-libsodium` on iPhone). The vectors were generated with `libsodium-wrappers-sumo` 0.8.4 and cross-checked with Python's `hashlib` and `hmac`. `generate-vectors.mjs` regenerates them.

## Versioning

Every domain string ends in a version (`/v1`, `tenggoPW`). A change to any rule below means a new version string and a migration, never a silent edit. AAD strings are UTF-8, fields joined with `|`.

## 1. Passphrase to keys

| Step | Rule |
| --- | --- |
| Passphrase bytes | UTF-8 of the passphrase normalized to Unicode NFC, so the same passphrase typed on any keyboard gives the same bytes |
| Salt | 16 random bytes per account (`accounts.kdf_salt`) |
| Master secret | `crypto_pwhash`, Argon2id13, 32 bytes out, opslimit 3, memlimit 64 MiB. Params are stored in `accounts.kdf_params` so they can be raised later |
| Split | `crypto_kdf_derive_from_key`, context `tenggoPW`: id 1 = `kek` (never leaves the device), id 2 = `authKey` (sent at login) |
| Server check | Server stores SHA-256(`authKey`) and compares in constant time |

## 2. Items

| Field | Rule |
| --- | --- |
| Cipher | `crypto_aead_xchacha20poly1305_ietf`, key = vault key, fresh random 24-byte nonce on every write |
| AAD | `tenggo/item/v1|<id>|<kind>|<vkVersion>|<schema>` |
| Plaintext | The entry payload JSON from the architecture spec, UTF-8 |

Decryption failure is never shown as an empty entry. It is logged locally (without content) and the item is skipped until the next sync.

## 3. Recovery key

| Step | Rule |
| --- | --- |
| Key | 15 random bytes (120 bits) |
| Text | Crockford base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), 24 characters, shown as 6 groups of 4 with dashes |
| Parsing | Uppercase, remove spaces and dashes, map `O` to `0` and `I`, `L` to `1`, decode. Reject if not 24 characters |
| Recovery master | `crypto_generichash` (BLAKE2b-256), message = the 15 bytes, key = `accounts.recovery_salt` (16 random bytes) |
| Split | `crypto_kdf_derive_from_key`, context `tenggoRK`: id 1 = recovery wrap key, id 2 = recovery auth key |
| Wrap | XChaCha20-Poly1305 of the vault key, AAD `tenggo/recovery-wrap/v1|vk=<vkVersion>`, stored in `accounts.recovery_wrap` as nonce + ciphertext |
| Server check | SHA-256(recovery auth key) in `accounts.recovery_auth_hash` |

## 4. Device keys

| Step | Rule |
| --- | --- |
| Device seed | 32 random bytes, made on the device, never sent |
| Keys | `crypto_kdf_derive_from_key`, context `tenggoDV`: id 1 seeds `crypto_box_seed_keypair` (X25519), id 2 seeds `crypto_sign_seed_keypair` (Ed25519) |
| iPhone storage | The seed in the Keychain through `expo-secure-store` with `requireAuthentication` |
| Web storage | The seed wrapped with XChaCha20-Poly1305 under `kek`, AAD `tenggo/device-wrap/v1|<deviceId>`, in IndexedDB. This wrap always exists, as the fallback |
| Passkey PRF (web, optional) | The WebAuthn PRF input is UTF-8 `tenggo/passkey-prf/v1|<deviceId>`. Its 32-byte output goes through `crypto_kdf_derive_from_key`, context `tenggoPK`, id 1, to the PRF key. A second wrap of the seed under it uses AAD `tenggo/device-wrap-prf/v1|<deviceId>` |
| Recovery key on the setup browser | The 15 recovery key bytes wrapped with XChaCha20-Poly1305 under subkey id 3 of the device seed (context `tenggoDV`), AAD `tenggo/recovery-key-local/v1|<deviceId>`, in IndexedDB. Only this browser can reveal the key |

## 5. Vault key to a device

`crypto_box_seal(vaultKey, device X25519 public key)`, stored in `devices.vk_seal` with `vk_version`. Sealing is randomized, so the vector is a fixed ciphertext to open.

## 6. Approval code

Version 2 (decision 86; version 1, 6 digits, is withdrawn: a server choosing the request id could try about a million ids until a key pair of its own matched). BLAKE2b-256 (`crypto_generichash`, no key) over: UTF-8 `tenggo/approval-code/v2|`, then the new device's X25519 public key (32 bytes), its Ed25519 public key (32 bytes), and the UTF-8 request id. Take the first 60 bits of the hash as 12 Crockford base32 characters (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, most significant bit first, the same bit order as the recovery key) and show them as `YJEQ-PDYW-DCW1`. Both devices compute it from the keys they hold, never from a code the server sends. Matching it by trying request ids takes about 2^60 hashes.

### 6a. Key check

After an approval both devices show a 6-digit key check (decision 87): BLAKE2b-256 over UTF-8 `tenggo/key-check/v1|`, the vault key (32 bytes), then UTF-8 `|<vkVersion>|<requestId>`. Take the first 4 bytes as an unsigned big-endian integer, mod 1,000,000, left-pad to 6 digits, show as `063 440`. The approver computes it from the key it sealed, the new device from the key it opened, so a server that sealed a key of its own can't make the two match without knowing the account's vault key.

## 7. Signatures

| Use | Signed message |
| --- | --- |
| Login challenge | UTF-8 `tenggo/login/v1|<deviceId>|<challenge as base64url, no padding>`. The server issues a 32-byte random challenge valid for 60 seconds |
| Approval | UTF-8 `tenggo/approve/v1|<requestId>|vk=<vkVersion>|` followed by the sealed bytes. The server checks it against the approver's stored Ed25519 key before storing the seal. The request id is the pending device's id |
| Status poll | A pending device signs UTF-8 `tenggo/status/v1|<deviceId>|<unix seconds>` for `GET /devices/:id/status`. The server accepts it within 60 seconds of its own clock |

## 8. Server-side secrets

| Use | Rule |
| --- | --- |
| Email normalization | Trim, then lowercase. No dot or plus stripping |
| Fake salt for unknown emails | First 16 bytes of HMAC-SHA256(`FAKE_SALT_SECRET`, email_norm) |
| Fake recovery salt for unknown emails | First 16 bytes of HMAC-SHA256(K, email_norm), where K = HMAC-SHA256(`FAKE_SALT_SECRET`, UTF-8 `tenggo/fake-recovery-salt/v1`). A separate key, so a fake recovery salt never equals the fake KDF salt of another email |
| Access token | base64url (no padding) of the UTF-8 JSON claims `{"d":deviceId,"a":accountId,"e":expiry in unix seconds}`, then `.`, then base64url of HMAC-SHA256(`ACCESS_TOKEN_SECRET`, the first part as UTF-8). Valid 15 minutes. Opaque to clients |
| Server primitives | The API runs in workerd, where libsodium cannot load. It computes SHA-256, HMAC-SHA256 and Ed25519 verification with WebCrypto, which give the same bytes; the test vectors prove it |
| Email code | 6 random digits. Stored as HMAC-SHA256(`EMAIL_CODE_SECRET`, email_norm + ":" + code). Valid 10 minutes, 5 tries, resend after 60 seconds |

## 9. Device roster

The list of devices the account trusts (decision 95). Only holders of the vault key can make or change it; the server stores it as an opaque blob and can't add a device to it.

| Step | Rule |
| --- | --- |
| Roster key | `crypto_kdf_derive_from_key`, context `tenggoVK`, id 1, of the vault key |
| Encoding | UTF-8 `tenggo/roster/v1|vk=<vkVersion>|v=<version>`, then for each device, sorted by id in byte order, `
<id>|<X25519 public key>|<Ed25519 public key>` with both keys base64url without padding |
| MAC | BLAKE2b-256 (`crypto_generichash`), message = the encoding, key = the roster key. Compared in constant time |
| Fields | `version` and `vkVersion` are whole numbers from 1; a device id is 1 to 64 characters of `A-Z a-z 0-9 _ -`; each key is the canonical base64url of exactly 32 bytes; no id appears twice. A roster breaking any of these is not made and does not verify, so the encoding has one reading |
| Version | Starts at 1 and goes up by one with every change (approval, removal, rotation). A device keeps the highest version it verified and ignores a lower one |
| Key version | A roster is made under one vault key version; after a rotation the next roster is made under the new key |

## 10. Rotation proof

Made by the rotating device with the old vault key, checked by every other device before it adopts a picked-up key (decision 95), so a server can't hand a device a key of its own.

| Step | Rule |
| --- | --- |
| Rotation key | `crypto_kdf_derive_from_key`, context `tenggoVK`, id 2, of the old vault key |
| New key hash | BLAKE2b-256 of the new vault key, no key |
| Proof | BLAKE2b-256, message = UTF-8 `tenggo/rotation/v1|vk=<new vkVersion>|` followed by the new key hash (32 bytes), key = the rotation key. Compared in constant time |

## Test vectors

`test-vectors.json` has one block per section above, with fixed inputs and expected outputs. Milestone 1 is done only when a Vitest suite in `packages/core` reproduces every value with `libsodium-wrappers-sumo`. Milestone 4 adds a debug-only self-test in the iPhone app that reproduces the same values with `react-native-libsodium` on a real device.
