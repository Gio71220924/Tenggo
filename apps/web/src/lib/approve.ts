// Approve or deny another browser from this one (docs/screens.md, WebApproveDevice; decision 57). The vault key is
// sealed to the new device's own public key and the approval is signed with this device's key.
import {
  Ok,
  approvalCode,
  base64UrlNoPad,
  formatApprovalCode,
  keyCheck,
  fromBase64Url,
  sealVaultKey,
  signApproval,
  type DeviceInfoBody,
} from '@tenggo/core';
import { request } from './api';
import type { TenggoDb } from './db';
import { keepRoster, nextRoster } from './roster';
import { accessToken, checkPassphrase, type Session } from './session';

/** The code for a pending request, computed here from the keys the device list carries. */
export const requestCode = (x: Session, d: DeviceInfoBody) =>
  formatApprovalCode(approvalCode(x.s, fromBase64Url(d.boxPublicKey), fromBase64Url(d.signPublicKey), d.id));

/** Returns the key check both browsers show after the approval (decision 87). */
export async function approveDevice(db: TenggoDb, x: Session, target: DeviceInfoBody, passphrase: string): Promise<string> {
  checkPassphrase(x, passphrase);
  const sealed = sealVaultKey(x.s, x.vaultKey, fromBase64Url(target.boxPublicKey));
  const signature = signApproval(x.s, x.keys.sign.privateKey, target.id, x.vkVersion, sealed);
  // Decision 95: the roster gains this device in the same request, with the keys the approval code was shown for.
  const entry = { id: target.id, boxPublicKey: target.boxPublicKey, signPublicKey: target.signPublicKey };
  const roster = await nextRoster(db, x, (devices) => [...devices.filter((d) => d.id !== target.id), entry]);
  await request(Ok, 'POST', `/v1/devices/${target.id}/approve`, {
    token: await accessToken(),
    body: { vkSeal: base64UrlNoPad(sealed), vkVersion: x.vkVersion, signature: base64UrlNoPad(signature), roster },
  });
  await keepRoster(db, roster);
  return keyCheck(x.s, x.vaultKey, x.vkVersion, target.id);
}

export const denyDevice = async (id: string) => request(Ok, 'POST', `/v1/devices/${id}/deny`, { token: await accessToken() });
