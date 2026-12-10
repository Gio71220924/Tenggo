// Vault rotation, passphrase change, recovery and deletion (milestone 2 criterion 9, decision 31).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ItemVersionResponse, LoginResponse, PreloginResponse, RecoveryCompleteResponse, RecoveryStartResponse, RotateResponse, approvalMessage, fromBase64Url, randomBytes, sha256 } from '@tenggo/core/server';
import { b64, errorOf, harness, nextRoster, kdfParams, login, newDevice, parse, rand, signUp, tokenFor, type Harness, type TestAccount } from './helpers';

const uuid4 = () => crypto.randomUUID();
const put = (h: Harness, token: string, id: string, baseVersion: number, vkVersion = 1) =>
  h.call('PUT', `/v1/items/${id}`, { kind: 'entry', vkVersion, nonce: rand(24), ciphertext: rand(64), baseVersion }, { token });

async function approve(h: Harness, token: string, approver: TestAccount, requestId: string) {
  const vkSeal = rand(80);
  const signature = b64(await approver.device.sign(approvalMessage(requestId, 1, fromBase64Url(vkSeal))));
  expect((await h.call('POST', `/v1/devices/${requestId}/approve`, { vkSeal, vkVersion: 1, signature, roster: await nextRoster(requestId) }, { token })).status).toBe(200);
}

/** A user with two active browsers and items a (v1), b (v2) and a tombstone c (v4). */
async function setup(h: Harness) {
  const user = await signUp(h);
  const token = await tokenFor(h, user.deviceId, user.device);
  const second = await login(h, user);
  await approve(h, token, user, second.deviceId);
  const [a, b, c] = [uuid4(), uuid4(), uuid4()];
  await put(h, token, a, 0);
  await put(h, token, b, 0);
  await put(h, token, c, 0);
  await h.call('DELETE', `/v1/items/${c}?baseVersion=3`, undefined, { token });
  return { user, token, second, a, b, c };
}

const rotateBody = async (user: { authKey: Uint8Array; deviceId: string }, items: [string, number][], deviceIds: string[], vkVersion = 2) => ({
  authKey: b64(user.authKey),
  roster: await nextRoster(user.deviceId, vkVersion),
  rotationProof: rand(32),
  vkVersion,
  items: items.map(([id, baseVersion]) => ({ id, nonce: rand(24), ciphertext: rand(64), baseVersion })),
  seals: deviceIds.map((deviceId) => ({ deviceId, vkSeal: rand(80) })),
  recoverySalt: rand(16),
  recoveryAuthHash: rand(32),
  recoveryWrap: rand(72),
});

async function snapshot(accountId: string) {
  const [items, devices, account] = await env.DB.batch<Record<string, string | number | null>>([
    env.DB.prepare('select id, vk_version, version, nonce from items where account_id = ? order by id').bind(accountId),
    env.DB.prepare(`select id, vk_version, vk_seal from devices where account_id = ? and status = 'active' order by id`).bind(accountId),
    env.DB.prepare('select vk_version, items_version, recovery_wrap, recovery_salt, recovery_auth_hash from accounts where id = ?').bind(accountId),
  ]);
  return { items: items?.results, devices: devices?.results, account: account?.results };
}

describe('vault rotation', () => {
  it('moves every live item and every active device to the new key in one go', async () => {
    const h = harness();
    const { user, token, second, a, b, c } = await setup(h);
    const body = await rotateBody(
      user,
      [
        [a, 1],
        [b, 2],
      ],
      [user.deviceId, second.deviceId],
    );
    expect(parse(RotateResponse, await h.call('POST', '/v1/vault/rotate', body, { token }))).toEqual({ vkVersion: 2, cursor: 6 });
    const after = await snapshot(user.accountId);
    expect(after.account).toEqual([
      { vk_version: 2, items_version: 6, recovery_wrap: body.recoveryWrap, recovery_salt: body.recoverySalt, recovery_auth_hash: body.recoveryAuthHash },
    ]);
    const byId = Object.fromEntries((after.items ?? []).map((i) => [String(i.id), i]));
    expect([byId[a]?.vk_version, byId[a]?.version, byId[b]?.vk_version, byId[b]?.version]).toEqual([2, 5, 2, 6]);
    expect([byId[c]?.vk_version, byId[c]?.version]).toEqual([1, 4]);
    expect(after.devices?.every((d) => d.vk_version === 2)).toBe(true);
    expect((await put(h, token, a, 5, 1)).body).toMatchObject({ error: 'vault_rotated' });
    expect(parse(ItemVersionResponse, await put(h, token, a, 5, 2))).toEqual({ version: 7 });
  });

  it('needs the current authKey besides the session (decision 92)', async () => {
    const h = harness();
    const { user, token, second, a, b } = await setup(h);
    const before = await snapshot(user.accountId);
    const body = { ...(await rotateBody(user, [[a, 1], [b, 2]], [user.deviceId, second.deviceId])), authKey: rand(32) };
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', body, { token }))).toEqual({ error: 'unauthorized' });
    expect(await snapshot(user.accountId)).toEqual(before);
  });

  it('changes nothing when an item is stale or missing', async () => {
    const h = harness();
    const { user, token, second, a, b } = await setup(h);
    const before = await snapshot(user.accountId);
    const devices = [user.deviceId, second.deviceId];
    const stale = await rotateBody(
      user,
      [
        [a, 1],
        [b, 1],
      ],
      devices,
    );
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', stale, { token }))).toEqual({ error: 'conflict' });
    expect(await snapshot(user.accountId)).toEqual(before);
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', await rotateBody(user, [[a, 1]], devices), { token }))).toEqual({ error: 'conflict' });
    expect(await snapshot(user.accountId)).toEqual(before);
  });

  it('changes nothing without a seal for every active device, or with the wrong version', async () => {
    const h = harness();
    const { user, token, second, a, b } = await setup(h);
    const before = await snapshot(user.accountId);
    const items: [string, number][] = [
      [a, 1],
      [b, 2],
    ];
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', await rotateBody(user, items, [user.deviceId]), { token }))).toEqual({ error: 'conflict' });
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', await rotateBody(user, items, [user.deviceId, second.deviceId], 3), { token }))).toEqual({ error: 'conflict' });
    expect(await snapshot(user.accountId)).toEqual(before);
  });

  it('never leaves items on two keys when a write races the rotation', async () => {
    const h = harness();
    const { user, token, second, a, b } = await setup(h);
    const body = await rotateBody(
      user,
      [
        [a, 1],
        [b, 2],
      ],
      [user.deviceId, second.deviceId],
    );
    await Promise.all([h.call('POST', '/v1/vault/rotate', body, { token }), put(h, token, a, 1)]);
    const vk = (await snapshot(user.accountId)).account?.[0]?.vk_version;
    const live = await env.DB.prepare('select distinct vk_version from items where account_id = ? and deleted = 0').bind(user.accountId).all();
    expect(live.results).toEqual([{ vk_version: vk }]);
  });

  it('never leaves a device active on an old key when an approval races the rotation (decision 93)', async () => {
    const h = harness();
    const { user, token, second, a, b } = await setup(h);
    const pending = await login(h, user, { ip: '198.51.100.9' });
    const vkSeal = rand(80);
    const signature = b64(await user.device.sign(approvalMessage(pending.deviceId, 1, fromBase64Url(vkSeal))));
    const body = await rotateBody(
      user,
      [
        [a, 1],
        [b, 2],
      ],
      [user.deviceId, second.deviceId],
    );
    await Promise.all([h.call('POST', '/v1/vault/rotate', body, { token }), h.call('POST', `/v1/devices/${pending.deviceId}/approve`, { vkSeal, vkVersion: 1, signature, roster: await nextRoster(pending.deviceId) }, { token })]);
    const vk = (await snapshot(user.accountId)).account?.[0]?.vk_version;
    const stale = await env.DB.prepare(`select count(*) as n from devices where account_id = ? and status = 'active' and vk_version != ?`).bind(user.accountId, vk).first<{ n: number }>();
    expect(stale?.n).toBe(0);
  });
});

describe('passphrase change', () => {
  it('checks the current key, then replaces the salt and auth hash', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    const newKey = randomBytes(32);
    const change = { authKey: b64(user.authKey), kdfSalt: rand(16), kdfParams, authHash: b64(await sha256(newKey)) };
    expect(errorOf(await h.call('PUT', '/v1/account/passphrase', { ...change, authKey: rand(32) }, { token }))).toEqual({ error: 'unauthorized' });
    expect((await h.call('PUT', '/v1/account/passphrase', change, { token })).status).toBe(200);
    expect(parse(PreloginResponse, await h.call('POST', '/v1/auth/prelogin', { email: user.email })).kdfSalt).toBe(change.kdfSalt);
    const withKey = async (authKey: Uint8Array) => h.call('POST', '/v1/auth/login', { email: user.email, authKey: b64(authKey), device: (await newDevice()).body });
    expect((await withKey(user.authKey)).status).toBe(401);
    expect((await withKey(newKey)).status).toBe(201);
  });

  it('signs other browsers out and denies waiting requests; iPhones and this device keep working', async () => {
    const h = harness();
    const { user, token, second } = await setup(h);
    const iphone = await newDevice('ios');
    const iphoneLogin = parse(LoginResponse, await h.call('POST', '/v1/auth/login', { email: user.email, authKey: b64(user.authKey), device: iphone.body }));
    await approve(h, token, user, iphoneLogin.deviceId);
    const waiting = await login(h, user);
    const change = { authKey: b64(user.authKey), kdfSalt: rand(16), kdfParams, authHash: b64(await sha256(randomBytes(32))) };
    expect((await h.call('PUT', '/v1/account/passphrase', change, { token })).status).toBe(200);
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: second.deviceId }))).toEqual({ error: 'device_removed' });
    expect(await tokenFor(h, iphoneLogin.deviceId, iphone)).toBeTruthy();
    expect((await h.call('GET', '/v1/devices', undefined, { token })).status).toBe(200);
    expect((await env.DB.prepare('select status from devices where id = ?').bind(waiting.deviceId).first())?.status).toBe('denied');
  });

  it('counts wrong keys like failed logins', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    const wrong = { authKey: rand(32), kdfSalt: rand(16), kdfParams, authHash: rand(32) };
    for (let i = 0; i < 3; i++) await h.call('PUT', '/v1/account/passphrase', wrong, { token });
    expect(errorOf(await h.call('PUT', '/v1/account/passphrase', { ...wrong, authKey: b64(user.authKey) }, { token })).error).toBe('rate_limited');
  });
});

describe('recovery', () => {
  const start = (h: Harness, email: string, key: Uint8Array | string) =>
    h.call('POST', '/v1/recovery/start', { email, recoveryAuthKey: typeof key === 'string' ? key : b64(key) });

  async function complete(h: Harness, user: TestAccount, recoveryAuthKey: Uint8Array) {
    const authKey = randomBytes(32);
    const newRecovery = randomBytes(32);
    const device = await newDevice('ios');
    const body = {
      email: user.email,
      recoveryAuthKey: b64(recoveryAuthKey),
      kdfSalt: rand(16),
      kdfParams,
      authHash: b64(await sha256(authKey)),
      recoverySalt: rand(16),
      recoveryAuthHash: b64(await sha256(newRecovery)),
      recoveryWrap: rand(72),
      device: { ...device.body, vkSeal: rand(80) },
    };
    return { reply: await h.call('POST', '/v1/recovery/complete', body), authKey, newRecovery, device, body };
  }

  it('releases the recovery wrap for the right recovery key only', async () => {
    const h = harness();
    const user = await signUp(h);
    expect(parse(RecoveryStartResponse, await start(h, user.email, user.recoveryAuthKey))).toEqual({ recoveryWrap: user.keys.recoveryWrap, vkVersion: 1 });
    const wrong = await start(h, user.email, rand(32));
    expect(wrong).toEqual({ status: 401, body: { error: 'unauthorized' } });
    expect(await start(h, 'nobody@example.com', rand(32))).toEqual(wrong);
  });

  it('sets new keys and registers this device; the old recovery key stops working', async () => {
    const h = harness();
    const user = await signUp(h);
    const done = await complete(h, user, user.recoveryAuthKey);
    const { deviceId } = parse(RecoveryCompleteResponse, done.reply);
    expect(await env.DB.prepare('select status, vk_version, vk_seal from devices where id = ?').bind(deviceId).first()).toEqual({
      status: 'active',
      vk_version: 1,
      vk_seal: done.body.device.vkSeal,
    });
    expect(await tokenFor(h, deviceId, done.device)).toBeTruthy();
    expect((await start(h, user.email, user.recoveryAuthKey)).status).toBe(401);
    expect((await start(h, user.email, done.newRecovery)).status).toBe(200);
    expect((await complete(h, user, user.recoveryAuthKey)).reply.status).toBe(401);
    const loggedIn = await h.call('POST', '/v1/auth/login', { email: user.email, authKey: b64(done.authKey), device: (await newDevice()).body });
    expect(loggedIn.status).toBe(201);
  });

  it('keeps active devices signed in and denies waiting requests', async () => {
    const h = harness();
    const { user, second } = await setup(h);
    const waiting = await login(h, user);
    expect((await complete(h, user, user.recoveryAuthKey)).reply.status).toBe(201);
    expect(await tokenFor(h, second.deviceId, second.device)).toBeTruthy();
    expect((await env.DB.prepare('select status from devices where id = ?').bind(waiting.deviceId).first())?.status).toBe('denied');
  });

  it('adds one device at most when the same recovery is sent twice at once (decision 93)', async () => {
    const h = harness();
    const user = await signUp(h);
    const first = await complete(h, user, user.recoveryAuthKey);
    expect(first.reply.status).toBe(201);
    // The same body again, as a retry that lost the race would send it: the old key no longer matches.
    const [again] = await Promise.all([h.call('POST', '/v1/recovery/complete', first.body), h.call('POST', '/v1/recovery/complete', first.body)]);
    expect(again.status).not.toBe(201);
    const active = await env.DB.prepare(`select count(*) as n from devices where account_id = ? and status = 'active'`).bind(user.accountId).first<{ n: number }>();
    expect(active?.n).toBe(2);
  });

  it('locks after 3 wrong recovery keys', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 3; i++) await start(h, user.email, rand(32));
    expect(errorOf(await start(h, user.email, user.recoveryAuthKey)).error).toBe('rate_limited');
  });
});

describe('account deletion', () => {
  it('needs a fresh auth key, then removes the content and tells every device', async () => {
    const h = harness();
    const { user, token, second } = await setup(h);
    expect(errorOf(await h.call('DELETE', '/v1/account', { authKey: rand(32) }, { token }))).toEqual({ error: 'unauthorized' });
    expect((await h.call('DELETE', '/v1/account', { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    expect((await env.DB.prepare('select count(*) as n from items').first())?.n).toBe(0);
    expect(errorOf(await h.call('GET', '/v1/devices', undefined, { token }))).toEqual({ error: 'device_removed' });
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: second.deviceId }))).toEqual({ error: 'device_removed' });
    const account = await env.DB.prepare('select email_norm, auth_hash, deleted_at from accounts where id = ?').bind(user.accountId).first();
    expect(account).toEqual({ email_norm: null, auth_hash: null, deleted_at: h.now() });
    h.tick(60_000);
    const again = await signUp(h, user.email);
    expect(again.accountId).not.toBe(user.accountId);
  });
});
