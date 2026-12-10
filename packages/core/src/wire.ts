// Request and response bodies for every /v1 endpoint, shared by the API and both apps.
// Binary fields are base64url without padding (decision 20); times are unix seconds.
import { z } from 'zod';
import { fromBase64Url } from './bytes';

const decodedLength = (v: string) => {
  try {
    return fromBase64Url(v).length;
  } catch {
    return -1;
  }
};
/** base64url of exactly `n` bytes. */
const b64 = (n: number) => z.string().refine((v) => decodedLength(v) === n, `Expected ${n} bytes as base64url`);
/** base64url of `min` to `max` bytes. */
const b64Between = (min: number, max: number) =>
  z
    .string()
    .max(Math.ceil((max * 4) / 3))
    .refine((v) => {
      const n = decodedLength(v);
      return n >= min && n <= max;
    }, `Expected ${min} to ${max} bytes as base64url`);

const SALT = b64(16);
const HASH = b64(32);
const KEY = b64(32);
const SIGNATURE = b64(64);
/** crypto_box_seal of the 32-byte vault key. */
const SEAL = b64(80);
/** Nonce (24) + vault key (32) + tag (16). */
const RECOVERY_WRAP = b64(72);
export const MAX_ITEM_BYTES = 256 * 1024;

const email = z.string().trim().max(254).pipe(z.email());
const unix = z.int().nonnegative();
const deviceId = z.uuid();
const itemId = z.uuidv4();
const vkVersion = z.int().min(1);
const itemKind = z.enum(['entry', 'app_list', 'day_off']);
const pushToken = z.string().min(1).max(512).nullish();

/** Argon2id parameters; never weaker than the defaults (opslimit 3, 64 MiB). */
export const KdfParamsSchema = z.strictObject({
  opslimit: z.int().min(3).max(10),
  memlimit: z
    .int()
    .min(64 * 1024 * 1024)
    .max(1024 * 1024 * 1024),
});

const NewDevice = z.strictObject({
  platform: z.enum(['ios', 'web']),
  boxPublicKey: KEY,
  signPublicKey: KEY,
  pushToken,
});
/** A device that holds the vault key from the start: the first device, or one recovered with the recovery key. */
const NewActiveDevice = NewDevice.extend({ vkSeal: SEAL });

const AccountKeys = {
  kdfSalt: SALT,
  kdfParams: KdfParamsSchema,
  authHash: HASH,
  recoverySalt: SALT,
  recoveryAuthHash: HASH,
  recoveryWrap: RECOVERY_WRAP,
};

export const Ok = z.strictObject({ ok: z.literal(true) });

export const ErrorBody = z.strictObject({
  error: z.enum([
    'bad_request',
    'unauthorized',
    'device_removed',
    'not_found',
    'conflict',
    'vault_rotated',
    'rate_limited',
    'invalid_code',
    'code_expired',
    'bad_signature',
    'expired',
    'internal',
  ]),
  retryAfter: unix.optional(),
  triesLeft: z.int().nonnegative().optional(),
});

// Accounts and auth

export const PreloginRequest = z.strictObject({ email });
export const PreloginResponse = z.strictObject({ kdfSalt: SALT, kdfParams: KdfParamsSchema, recoverySalt: SALT });

export const EmailCodeRequest = z.strictObject({ email });

export const CreateAccountRequest = z.strictObject({ email, code: z.string().regex(/^\d{6}$/), ...AccountKeys, device: NewActiveDevice });
export const CreateAccountResponse = z.strictObject({ accountId: z.uuid(), deviceId });

export const LoginRequest = z.strictObject({ email, authKey: KEY, device: NewDevice });
export const LoginResponse = z.strictObject({ deviceId, expiresAt: unix });

/** Decision 21: the first call asks for a challenge, the second answers it. */
export const ChallengeRequest = z.strictObject({ deviceId });
export const AnswerRequest = z.strictObject({ deviceId, challenge: b64(32), signature: SIGNATURE, pushToken });
export const TokenRequest = z.union([ChallengeRequest, AnswerRequest]);
export const ChallengeResponse = z.strictObject({ challenge: b64(32), expiresAt: unix });
export const TokenResponse = z.strictObject({ accessToken: z.string().min(1), expiresAt: unix });

// Devices

export const DeviceInfo = z.strictObject({
  id: deviceId,
  label: z.string(),
  platform: z.enum(['ios', 'web']),
  status: z.enum(['pending', 'active']),
  current: z.boolean(),
  createdAt: unix,
  lastSeenAt: unix.nullable(),
  /** Pending requests only. */
  expiresAt: unix.nullable(),
  boxPublicKey: KEY,
  signPublicKey: KEY,
});
export const DevicesResponse = z.strictObject({ devices: z.array(DeviceInfo) });

/** Decision 22: query of GET /devices/:id/status. */
export const StatusQuery = z.strictObject({ t: z.coerce.number().pipe(unix), sig: SIGNATURE });
/**
 * Decision 95: the device roster. The server stores it as is and only checks that each change moves its version up by
 * one; devices check its MAC with the vault key (crypto-spec §9).
 */
export const RosterBody = z.strictObject({
  version: z.int().min(1),
  vkVersion,
  devices: z.array(z.strictObject({ id: deviceId, boxPublicKey: KEY, signPublicKey: KEY })).min(1).max(50),
  mac: HASH,
});
export const RosterResponse = z.strictObject({ roster: RosterBody.nullable() });
export const PutRosterRequest = z.strictObject({ roster: RosterBody });

export const StatusResponse = z.strictObject({
  status: z.enum(['pending', 'approved', 'denied', 'expired']),
  vkSeal: SEAL.optional(),
  vkVersion: vkVersion.optional(),
  /** Decision 95: the proof of the rotation to `vkVersion`, when there was one (crypto-spec §10). */
  rotationProof: HASH.optional(),
});

/** The approver's roster with the new device added (required once the web sends it, step 10.4). */
export const ApproveRequest = z.strictObject({ vkSeal: SEAL, vkVersion, signature: SIGNATURE, roster: RosterBody.optional() });
export const RemoveDeviceQuery = z.strictObject({ rotate: z.enum(['true', 'false']).optional() });
/** Decision 92: removing a device needs the current passphrase's authKey too; the roster without it, if it was listed. */
export const RemoveDeviceRequest = z.strictObject({ authKey: KEY, roster: RosterBody.optional() });

// Items

export const ItemRecord = z.strictObject({
  id: itemId,
  kind: itemKind,
  vkVersion,
  /** null on tombstones. */
  nonce: b64(24).nullable(),
  ciphertext: b64Between(16, MAX_ITEM_BYTES).nullable(),
  version: z.int().min(1),
  updatedAt: unix,
  deleted: z.boolean(),
});

export const ItemsQuery = z.strictObject({ since: z.coerce.number().pipe(z.int().nonnegative()) });
export const ItemsResponse = z.strictObject({ items: z.array(ItemRecord), cursor: z.int().nonnegative(), more: z.boolean() });

/** `baseVersion` 0 creates; otherwise it must match the stored version. */
export const PutItemRequest = z.strictObject({
  kind: itemKind,
  vkVersion,
  nonce: b64(24),
  ciphertext: b64Between(16, MAX_ITEM_BYTES),
  baseVersion: z.int().nonnegative(),
});
export const DeleteItemQuery = z.strictObject({ baseVersion: z.coerce.number().pipe(z.int().min(1)) });
export const ItemVersionResponse = z.strictObject({ version: z.int().min(1) });
/** 409 body: the stored item, so the client can merge (null when there is none). */
export const ItemConflict = z.strictObject({ error: z.enum(['conflict', 'vault_rotated']), current: ItemRecord.nullable() });

// Vault, passphrase, recovery, deletion

export const RotateRequest = z.strictObject({
  /** Decision 92: the current passphrase's authKey, not only a session. */
  authKey: KEY,
  vkVersion,
  /** Decision 93: at most 20,000 items and 50 seals per rotation. */
  items: z.array(z.strictObject({ id: itemId, nonce: b64(24), ciphertext: b64Between(16, MAX_ITEM_BYTES), baseVersion: z.int().min(1) })).max(20_000),
  seals: z.array(z.strictObject({ deviceId, vkSeal: SEAL })).min(1).max(50),
  /** Decision 95: the roster under the new key, and the proof made with the old one (required from step 10.4). */
  roster: RosterBody.optional(),
  rotationProof: HASH.optional(),
  /** Decision 67: every rotation comes with a new recovery key, since no browser holds the old one. */
  recoverySalt: SALT,
  recoveryAuthHash: HASH,
  recoveryWrap: RECOVERY_WRAP,
});
export const RotateResponse = z.strictObject({ vkVersion, cursor: z.int().nonnegative() });

export const PassphraseRequest = z.strictObject({ authKey: KEY, kdfSalt: SALT, kdfParams: KdfParamsSchema, authHash: HASH });

export const RecoveryStartRequest = z.strictObject({ email, recoveryAuthKey: KEY });
export const RecoveryStartResponse = z.strictObject({ recoveryWrap: RECOVERY_WRAP, vkVersion });
export const RecoveryCompleteRequest = z.strictObject({ email, recoveryAuthKey: KEY, ...AccountKeys, device: NewActiveDevice });
export const RecoveryCompleteResponse = z.strictObject({ deviceId });

export const DeleteAccountRequest = z.strictObject({ authKey: KEY });

export type ErrorCode = z.infer<typeof ErrorBody>['error'];
export type ItemRecordBody = z.infer<typeof ItemRecord>;
export type DeviceInfoBody = z.infer<typeof DeviceInfo>;

// Web reminders (decisions 80 to 85)

export const PushKeyResponse = z.strictObject({ publicKey: b64(65) });

export const ReminderRequest = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  /** Local time in 15-minute steps (decision 83). */
  time: z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/),
  /** Bit 0 = Monday ... bit 6 = Sunday. */
  days: z.int().min(1).max(127),
  /** IANA time zone; the API checks it is one it knows. */
  timeZone: z.string().min(1).max(64),
});

/** Decision 85: only the browsers' own push services, so the API never POSTs to a URL a client made up. */
export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  const host = url.hostname;
  return (
    url.protocol === 'https:' &&
    !url.port &&
    (host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' || host === 'web.push.apple.com' || host.endsWith('.notify.windows.com'))
  );
}
