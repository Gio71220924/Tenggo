// Optional passkey unlock through the WebAuthn PRF extension (decision 38). The passkey never meets the server:
// its PRF output only wraps this browser's device seed, and the passphrase wrap always stays.
import { base64UrlNoPad, fromBase64Url, passkeyPrfInput, prfKeyFrom, unwrapDeviceSeedPrf, wrapDeviceSeedPrf } from '@tenggo/core';
import { setDevice, type DeviceRecord, type TenggoDb } from './db';
import { openSession, sodium, type Session } from './session';

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: BufferSource } } };

export const passkeysAvailable = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials;

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** Asks the authenticator for the PRF output of `credentialId`; null when the browser or passkey has no PRF. */
async function prfOutput(credentialId: Uint8Array, deviceId: string): Promise<Uint8Array | null> {
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: new Uint8Array(credentialId) }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: new Uint8Array(passkeyPrfInput(deviceId)) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const first = (assertion?.getClientExtensionResults() as PrfResults | undefined)?.prf?.results?.first;
  return first ? new Uint8Array(first instanceof ArrayBuffer ? first : (first as ArrayBufferView).buffer) : null;
}

/** Creates a passkey and wraps the seed under its PRF key. 'no-prf' when this browser cannot unlock with it. */
export async function addPasskey(db: TenggoDb, x: Session): Promise<'added' | 'no-prf'> {
  const { device } = x;
  const created = (await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Tenggo' },
      user: { id: random(16), name: device.email, displayName: device.email },
      challenge: random(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!created) throw new Error('Passkey cancelled');
  const credentialId = new Uint8Array(created.rawId);
  const output = await prfOutput(credentialId, device.deviceId);
  if (!output) return 'no-prf';
  const prfKey = prfKeyFrom(x.s, output);
  const record: DeviceRecord = {
    ...device,
    credentialId: base64UrlNoPad(credentialId),
    prfSeedWrap: base64UrlNoPad(wrapDeviceSeedPrf(x.s, prfKey, x.seed, device.deviceId)),
  };
  prfKey.fill(0);
  output.fill(0);
  await setDevice(db, record);
  x.device = record;
  return 'added';
}

/** Unlock with the passkey. Throws when it is cancelled, fails, or gives no PRF output. */
export async function unlockWithPasskey(device: DeviceRecord): Promise<Session> {
  if (!device.credentialId || !device.prfSeedWrap) throw new Error('No passkey on this browser');
  const s = await sodium();
  const output = await prfOutput(fromBase64Url(device.credentialId), device.deviceId);
  if (!output) throw new Error('No PRF output');
  const prfKey = prfKeyFrom(s, output);
  try {
    return openSession(s, device, unwrapDeviceSeedPrf(s, prfKey, fromBase64Url(device.prfSeedWrap), device.deviceId));
  } finally {
    prfKey.fill(0);
    output.fill(0);
  }
}
