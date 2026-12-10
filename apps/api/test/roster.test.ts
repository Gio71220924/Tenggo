// The device roster's storage (decision 95): opaque to the server, kept to version + 1 under the current key version,
// written with approve, remove and rotate in the same batch; the status reply carries the last rotation's proof.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { RosterResponse, StatusResponse, approvalMessage, fromBase64Url, statusMessage } from '@tenggo/core/server';
import { b64, errorOf, harness, login, nextRoster, parse, rand, signUp, tokenFor, type Harness } from './helpers';

async function account(h: Harness) {
  const user = await signUp(h);
  return { user, token: await tokenFor(h, user.deviceId, user.device) };
}

const stored = async (h: Harness, token: string) => parse(RosterResponse, await h.call('GET', '/v1/roster', undefined, { token })).roster;

describe('roster', () => {
  it('starts empty and takes only the next version under the current key version', async () => {
    const h = harness();
    const { user, token } = await account(h);
    expect(await stored(h, token)).toBeNull();
    const first = await nextRoster(user.deviceId);
    expect((await h.call('PUT', '/v1/roster', { roster: first }, { token })).status).toBe(200);
    expect(await stored(h, token)).toEqual(first);
    expect(errorOf(await h.call('PUT', '/v1/roster', { roster: first }, { token }))).toEqual({ error: 'conflict' });
    expect(errorOf(await h.call('PUT', '/v1/roster', { roster: { ...first, version: 3 } }, { token }))).toEqual({ error: 'conflict' });
    expect(errorOf(await h.call('PUT', '/v1/roster', { roster: { ...first, version: 2, vkVersion: 2 } }, { token }))).toEqual({ error: 'conflict' });
    expect(await stored(h, token)).toEqual(first);
    expect((await h.call('PUT', '/v1/roster', { roster: await nextRoster(user.deviceId) }, { token })).status).toBe(200);
    expect((await stored(h, token))?.version).toBe(2);
  });

  it('is written with an approval, and a stale one leaves the request pending', async () => {
    const h = harness();
    const { user, token } = await account(h);
    const pending = await login(h, user);
    const vkSeal = rand(80);
    const signature = b64(await user.device.sign(approvalMessage(pending.deviceId, 1, fromBase64Url(vkSeal))));
    const stale = { ...(await nextRoster(pending.deviceId)), version: 5 };
    expect(errorOf(await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, { vkSeal, vkVersion: 1, signature, roster: stale }, { token }))).toEqual({ error: 'conflict' });
    expect((await env.DB.prepare('select status from devices where id = ?').bind(pending.deviceId).first<{ status: string }>())?.status).toBe('pending');
    const roster = await nextRoster(pending.deviceId);
    expect((await h.call('POST', `/v1/devices/${pending.deviceId}/approve`, { vkSeal, vkVersion: 1, signature, roster }, { token })).status).toBe(200);
    expect(await stored(h, token)).toEqual(roster);
  });

  it('is written with a removal, which may not list the removed device', async () => {
    const h = harness();
    const { user, token } = await account(h);
    const pending = await login(h, user);
    const listing = await nextRoster(pending.deviceId);
    expect(errorOf(await h.call('DELETE', `/v1/devices/${pending.deviceId}`, { authKey: b64(user.authKey), roster: listing }, { token }))).toEqual({ error: 'bad_request' });
    const roster = await nextRoster(user.deviceId);
    expect((await h.call('DELETE', `/v1/devices/${pending.deviceId}`, { authKey: b64(user.authKey), roster }, { token })).status).toBe(200);
    expect(await stored(h, token)).toEqual(roster);
  });

  it('comes with a rotation, whose proof the status reply carries', async () => {
    const h = harness();
    const { user, token } = await account(h);
    const rotationProof = rand(32);
    const roster = await nextRoster(user.deviceId, 2);
    const body = {
      authKey: b64(user.authKey),
      vkVersion: 2,
      items: [],
      seals: [{ deviceId: user.deviceId, vkSeal: rand(80) }],
      recoverySalt: rand(16),
      recoveryAuthHash: rand(32),
      recoveryWrap: rand(72),
      roster,
      rotationProof,
    };
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', { ...body, roster: { ...roster, vkVersion: 1 } }, { token }))).toEqual({ error: 'conflict' });
    expect(errorOf(await h.call('POST', '/v1/vault/rotate', { ...body, roster: { ...roster, version: 4 } }, { token }))).toEqual({ error: 'conflict' });
    expect((await h.call('POST', '/v1/vault/rotate', body, { token })).status).toBe(200);
    expect(await stored(h, token)).toEqual(roster);
    const t = Math.floor(h.now() / 1000);
    const sig = b64(await user.device.sign(statusMessage(user.deviceId, t)));
    expect(parse(StatusResponse, await h.call('GET', `/v1/devices/${user.deviceId}/status?t=${t}&sig=${sig}`))).toMatchObject({ status: 'approved', vkVersion: 2, rotationProof });
  });
});
