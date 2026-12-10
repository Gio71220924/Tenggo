// The device roster on the web (decisions 95, 96; crypto-spec §9). The browser keeps the newest roster it verified
// under its vault key; the server's copy is used only if it verifies. Rotations seal to roster devices only, so a
// device the server adds itself never gets a key.
import { DevicesResponse, Ok, RosterResponse, base64UrlNoPad, makeRoster, verifyRoster, type DeviceInfoBody, type Roster, type RosterDevice } from '@tenggo/core';
import { request } from './api';
import { getMeta, setMeta, type TenggoDb } from './db';
import { accessToken, type Session } from './session';

const fetchRoster = async () => (await request(RosterResponse, 'GET', '/v1/roster', { token: await accessToken() })).roster;
const fetchDevices = async () => (await request(DevicesResponse, 'GET', '/v1/devices', { token: await accessToken() })).devices;
const entry = (d: { id: string; boxPublicKey: string; signPublicKey: string }): RosterDevice => ({ id: d.id, boxPublicKey: d.boxPublicKey, signPublicKey: d.signPublicKey });
export const ownEntry = (x: Session): RosterDevice => ({
  id: x.device.deviceId,
  boxPublicKey: base64UrlNoPad(x.keys.box.publicKey),
  signPublicKey: base64UrlNoPad(x.keys.sign.publicKey),
});

export const localRoster = (db: TenggoDb) => getMeta<Roster>(db, 'roster');
/** Set when this browser was set up, approved or recovered after the roster existed: it never trusts the server's list. */
export const markRosterBorn = (db: TenggoDb) => setMeta(db, 'rosterBorn', true);
export const keepRoster = (db: TenggoDb, roster: Roster) => setMeta(db, 'roster', roster);

/**
 * The trusted roster, and the server's stored version (the next change must be that + 1). Adopts the server's copy if
 * it verifies under this session's key and is newer. With no roster anywhere, makes version 1: a browser from before
 * the roster takes the server's active devices, once (decision 96); any other lists only itself, so a server that hides
 * the roster can't get its own devices trusted.
 */
export async function ensureRoster(db: TenggoDb, x: Session): Promise<{ trusted: Roster | null; serverVersion: number }> {
  const [server, local] = await Promise.all([fetchRoster(), localRoster(db)]);
  if (server && server.vkVersion === x.vkVersion && verifyRoster(x.s, x.vaultKey, server) && server.version > (local?.version ?? 0)) {
    await keepRoster(db, server);
    return { trusted: server, serverVersion: server.version };
  }
  if (server && !local && server.vkVersion === x.vkVersion) console.warn('Ignored a roster that does not verify');
  if (local || server) return { trusted: local ?? null, serverVersion: server?.version ?? 0 };
  const legacy = !(await getMeta<boolean>(db, 'rosterBorn'));
  const devices = legacy ? (await fetchDevices()).filter((d) => d.status === 'active').map(entry) : [ownEntry(x)];
  if (!devices.some((d) => d.id === x.device.deviceId)) devices.push(ownEntry(x));
  const first = makeRoster(x.s, x.vaultKey, { version: 1, vkVersion: x.vkVersion, devices });
  try {
    await request(RosterResponse, 'PUT', '/v1/roster', { token: await accessToken(), body: { roster: first } });
  } catch {
    // Another browser made one first: next time it is fetched and checked.
    return { trusted: null, serverVersion: 0 };
  }
  await keepRoster(db, first);
  await markRosterBorn(db);
  return { trusted: first, serverVersion: 1 };
}

/**
 * The next roster: the trusted devices, minus those the server no longer lists, plus this one, changed by `change`, at the server's
 * version + 1. Made under `key` (the new key in a rotation). `devices` is the list the caller already fetched, if any.
 */
export async function nextRoster(
  db: TenggoDb,
  x: Session,
  change: (devices: RosterDevice[]) => RosterDevice[],
  opts: { key?: Uint8Array; vkVersion?: number; devices?: DeviceInfoBody[] } = {},
): Promise<Roster> {
  const [{ trusted, serverVersion }, listed] = await Promise.all([ensureRoster(db, x), opts.devices ?? fetchDevices()]);
  const known = new Set(listed.map((d) => d.id));
  // The device making the change holds the vault key, so it is always listed (a recovered browser isn't yet).
  const base = [...(trusted?.devices ?? []).filter((d) => known.has(d.id) && d.id !== x.device.deviceId), ownEntry(x)];
  return makeRoster(x.s, opts.key ?? x.vaultKey, { version: serverVersion + 1, vkVersion: opts.vkVersion ?? x.vkVersion, devices: change(base) });
}

/** After a recovery this browser holds the key but isn't listed yet: it adds itself. */
export async function listSelf(db: TenggoDb, x: Session): Promise<Roster | null> {
  const { trusted } = await ensureRoster(db, x);
  if (!trusted || trusted.devices.some((d) => d.id === x.device.deviceId)) return trusted;
  const roster = await nextRoster(db, x, (devices) => [...devices, ownEntry(x)]);
  await request(RosterResponse, 'PUT', '/v1/roster', { token: await accessToken(), body: { roster } });
  await keepRoster(db, roster);
  return roster;
}

/** Removes a device (decision 92: with the passphrase's authKey) and drops it from the roster if it was listed. */
export async function removeDevice(db: TenggoDb, x: Session, id: string, rotate: boolean, authKey: Uint8Array) {
  const { trusted } = await ensureRoster(db, x);
  const roster = trusted?.devices.some((d) => d.id === id) ? await nextRoster(db, x, (devices) => devices.filter((d) => d.id !== id)) : undefined;
  await request(Ok, 'DELETE', `/v1/devices/${id}?rotate=${rotate}`, { token: await accessToken(), body: { authKey: base64UrlNoPad(authKey), ...(roster ? { roster } : {}) } });
  if (roster) await keepRoster(db, roster);
}
