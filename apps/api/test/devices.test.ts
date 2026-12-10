// Sessions and devices (milestone 2 criteria 6, 8 and 10; decisions 22 and 27).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { DevicesResponse, StatusResponse, approvalMessage, fromBase64Url, statusMessage } from '@tenggo/core/server';
import { START, b64, errorOf, harness, nextRoster, login, parse, rand, signUp, tokenFor, type Harness, type TestDevice } from './helpers';

const MINUTE = 60_000;

async function status(h: Harness, deviceId: string, device: TestDevice, t = Math.floor(h.now() / 1000)) {
  const sig = b64(await device.sign(statusMessage(deviceId, t)));
  return h.call('GET', `/v1/devices/${deviceId}/status?t=${t}&sig=${sig}`);
}

async function approveBody(approver: TestDevice, requestId: string, vkVersion = 1) {
  const vkSeal = rand(80);
  const signature = b64(await approver.sign(approvalMessage(requestId, vkVersion, fromBase64Url(vkSeal))));
  return { roster: await nextRoster(requestId, vkVersion), vkSeal, vkVersion, signature };
}

describe('sessions', () => {
  it('need a valid, unexpired token', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    expect((await h.call('GET', '/v1/devices', undefined, { token })).status).toBe(200);
    expect(errorOf(await h.call('GET', '/v1/devices'))).toEqual({ error: 'unauthorized' });
    expect(errorOf(await h.call('GET', '/v1/devices', undefined, { token: `${token}x` }))).toEqual({ error: 'unauthorized' });
    h.tick(15 * MINUTE);
    expect(errorOf(await h.call('GET', '/v1/devices', undefined, { token }))).toEqual({ error: 'unauthorized' });
  });

  it('end for good when the device is removed', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, await approveBody(user.device, pending.deviceId), { token });
    const other = await tokenFor(h, pending.deviceId, pending.device);
    expect((await h.call('DELETE', `/v1/devices/${pending.deviceId}`, { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    expect(errorOf(await h.call('GET', '/v1/devices', undefined, { token: other }))).toEqual({ error: 'device_removed' });
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: pending.deviceId }))).toEqual({ error: 'device_removed' });
    h.tick(60 * MINUTE);
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: pending.deviceId }))).toEqual({ error: 'device_removed' });
  });
});

describe('device list', () => {
  it('shows active devices and pending requests with their keys, and hides expired requests', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    const { devices } = parse(DevicesResponse, await h.call('GET', '/v1/devices', undefined, { token }));
    expect(devices.map((d) => [d.id, d.status, d.current])).toEqual([
      [user.deviceId, 'active', true],
      [pending.deviceId, 'pending', false],
    ]);
    expect(devices[1]?.signPublicKey).toBe(pending.device.body.signPublicKey);
    expect(devices[1]?.expiresAt).toBe((START + 5 * MINUTE) / 1000);
    h.tick(5 * MINUTE);
    const later = parse(DevicesResponse, await h.call('GET', '/v1/devices', undefined, { token: await tokenFor(h, user.deviceId, user.device) }));
    expect(later.devices.map((d) => d.id)).toEqual([user.deviceId]);
  });
});

describe('approval status', () => {
  it('is pending, then approved with the seal', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    expect(parse(StatusResponse, await status(h, pending.deviceId, pending.device))).toEqual({ status: 'pending' });
    const token = await tokenFor(h, user.deviceId, user.device);
    const body = await approveBody(user.device, pending.deviceId);
    expect((await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, body, { token })).status).toBe(200);
    expect(parse(StatusResponse, await status(h, pending.deviceId, pending.device))).toEqual({ status: 'approved', vkSeal: body.vkSeal, vkVersion: 1 });
    expect(await tokenFor(h, pending.deviceId, pending.device)).toBeTruthy();
  });

  it('needs the waiting device’s own signature over the current time', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    expect(errorOf(await status(h, pending.deviceId, user.device))).toEqual({ error: 'unauthorized' });
    expect(errorOf(await status(h, pending.deviceId, pending.device, Math.floor(h.now() / 1000) - 61))).toEqual({ error: 'unauthorized' });
    expect((await status(h, pending.deviceId, pending.device, Math.floor(h.now() / 1000) - 60)).status).toBe(200);
  });

  it('expires after 5 minutes, and a denied request says so', async () => {
    const h = harness();
    const user = await signUp(h);
    const a = await login(h, user);
    const b = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    expect((await h.call('POST', `/v1/devices/${b.deviceId}/deny`, undefined, { token })).status).toBe(200);
    expect(parse(StatusResponse, await status(h, b.deviceId, b.device))).toEqual({ status: 'denied' });
    h.tick(5 * MINUTE);
    expect(parse(StatusResponse, await status(h, a.deviceId, a.device))).toEqual({ status: 'expired' });
    const late = await approveBody(user.device, a.deviceId);
    expect(errorOf(await h.call('POST', `/v1/devices/${a.deviceId}/approve`, late, { token: await tokenFor(h, user.deviceId, user.device) }))).toEqual({ error: 'expired' });
  });
});

describe('approve', () => {
  it('rejects a seal whose approval signature does not verify, and leaves the request pending', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    const body = await approveBody(user.device, pending.deviceId);
    const swapped = { ...body, vkSeal: rand(80) };
    expect(errorOf(await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, swapped, { token }))).toEqual({ error: 'bad_signature' });
    const signedByNewDevice = await approveBody(pending.device, pending.deviceId);
    expect(errorOf(await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, signedByNewDevice, { token }))).toEqual({ error: 'bad_signature' });
    expect((await env.DB.prepare('select status, vk_seal from devices where id = ?').bind(pending.deviceId).first())).toEqual({ status: 'pending', vk_seal: null });
  });

  it('needs the current vault key version', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    expect(errorOf(await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, await approveBody(user.device, pending.deviceId, 2), { token }))).toEqual({
      error: 'vault_rotated',
    });
  });

  it('only works on this account’s own pending requests', async () => {
    const h = harness();
    const user = await signUp(h);
    const stranger = await signUp(h, 'other@example.com', { ip: '198.51.100.9' });
    const theirs = await login(h, stranger, { ip: '198.51.100.9' });
    const token = await tokenFor(h, user.deviceId, user.device);
    expect(errorOf(await h.call('POST', `/v1/devices/${theirs.deviceId}/approve`, await approveBody(user.device, theirs.deviceId), { token }))).toEqual({
      error: 'not_found',
    });
    expect(errorOf(await h.call('POST', `/v1/devices/${theirs.deviceId}/deny`, undefined, { token }))).toEqual({ error: 'not_found' });
    expect(errorOf(await h.call('DELETE', `/v1/devices/${stranger.deviceId}`, { authKey: b64(user.authKey) }, { token }))).toEqual({ error: 'not_found' });
    expect(errorOf(await h.call('POST', '/v1/devices/not-a-uuid/deny', undefined, { token }))).toEqual({ error: 'bad_request' });
  });
});

describe('remove', () => {
  it('takes the device out of the list and records whether a rotation follows', async () => {
    const h = harness();
    const user = await signUp(h);
    const pending = await login(h, user);
    const token = await tokenFor(h, user.deviceId, user.device);
    // Decision 92: a session alone is not enough.
    expect(errorOf(await h.call('DELETE', `/v1/devices/${pending.deviceId}`, { authKey: rand(32) }, { token }))).toEqual({ error: 'unauthorized' });
    expect(errorOf(await h.call('DELETE', `/v1/devices/${pending.deviceId}`, undefined, { token }))).toEqual({ error: 'bad_request' });
    expect((await h.call('DELETE', `/v1/devices/${pending.deviceId}?rotate=true`, { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    expect((await h.call('DELETE', `/v1/devices/${pending.deviceId}`, { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    const { devices } = parse(DevicesResponse, await h.call('GET', '/v1/devices', undefined, { token }));
    expect(devices.map((d) => d.id)).toEqual([user.deviceId]);
    const events = await env.DB.prepare('select type from security_events where device_id = ? order by created_at').bind(pending.deviceId).all();
    expect(events.results.map((e) => e.type)).toEqual(['device_request', 'device_removed_rotate']);
  });
});
