// Change passphrase on this browser (docs/screens.md, WebChangePassphrase; decision 65). The vault key stays; only
// the server's auth hash and this browser's local wrap change. The server removes other browsers (decision 36).
import { DEFAULT_KDF_PARAMS, Ok, authHash, base64UrlNoPad, derivePassphraseKeys, fromBase64Url, unwrapDeviceSeed, wrapDeviceSeed } from '@tenggo/core';
import { request } from './api';
import { setDevice, type DeviceRecord, type TenggoDb } from './db';
import { accessToken, type Session } from './session';

/** Throws DecryptionError, before any request, when `current` is wrong. */
export async function changePassphrase(db: TenggoDb, x: Session, current: string, next: string) {
  const { s, device } = x;
  const b64 = base64UrlNoPad;
  const old = derivePassphraseKeys(s, current, fromBase64Url(device.kdfSalt), device.kdfParams);
  try {
    unwrapDeviceSeed(s, old.kek, fromBase64Url(device.seedWrap), device.deviceId).fill(0);
  } catch (err) {
    old.kek.fill(0);
    old.authKey.fill(0);
    throw err;
  }
  const kdfSalt = s.randombytes_buf(16);
  const fresh = derivePassphraseKeys(s, next, kdfSalt, DEFAULT_KDF_PARAMS);
  try {
    await request(Ok, 'PUT', '/v1/account/passphrase', {
      token: await accessToken(),
      body: { authKey: b64(old.authKey), kdfSalt: b64(kdfSalt), kdfParams: DEFAULT_KDF_PARAMS, authHash: b64(authHash(s, fresh.authKey)) },
    });
    const record: DeviceRecord = { ...device, kdfSalt: b64(kdfSalt), kdfParams: DEFAULT_KDF_PARAMS, seedWrap: b64(wrapDeviceSeed(s, fresh.kek, x.seed, device.deviceId)) };
    await setDevice(db, record);
    x.device = record;
    return record;
  } finally {
    for (const k of [old.kek, old.authKey, fresh.kek, fresh.authKey]) k.fill(0);
  }
}

/**
 * Delete all data (docs/screens.md, WebDeleteData): a fresh authKey from the passphrase, checked here first so a typo
 * doesn't count against the server's limit. The caller wipes this browser after (decision 63).
 */
export async function deleteAccount(x: Session, passphrase: string) {
  const { s, device } = x;
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, fromBase64Url(device.kdfSalt), device.kdfParams);
  try {
    unwrapDeviceSeed(s, kek, fromBase64Url(device.seedWrap), device.deviceId).fill(0);
    await request(Ok, 'DELETE', '/v1/account', { token: await accessToken(), body: { authKey: base64UrlNoPad(authKey) } });
  } finally {
    kek.fill(0);
    authKey.fill(0);
  }
}
