// Account creation in the browser (Setup): what goes to the server, and what stays here.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { CreateAccountRequest, fromBase64Url, parseRecoveryKey, toHex, unwrapRecoveryKeyLocal } from '@tenggo/core';
import { finishAccount, prepareAccount } from './account';
import { TenggoDb, getDevice } from './db';
import { currentSession, lock, unlockWithPassphrase } from './session';

const PASSPHRASE = 'river candle orbit maple';

afterEach(() => lock());

describe('account creation', () => {
  it('sends only hashes, wraps and public keys, and the body matches the wire schema', async () => {
    const p = await prepareAccount('gio@example.com', PASSPHRASE);
    const body = CreateAccountRequest.parse({ ...p.body, code: '123456' });
    expect(JSON.stringify(body)).not.toContain(PASSPHRASE);
    expect(body.device.platform).toBe('web');
  });

  it('stores this browser’s device, opens the session, and keeps the recovery key copy for this browser', async () => {
    const db = new TenggoDb(`test-${crypto.randomUUID()}`);
    const p = await prepareAccount('gio@example.com', PASSPHRASE);
    const deviceId = crypto.randomUUID();
    const shown = await finishAccount(db, p, crypto.randomUUID(), deviceId);
    expect(shown).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    const x = currentSession();
    expect(x?.device.deviceId).toBe(deviceId);
    const record = await getDevice(db);
    if (!record?.recoveryKeyWrap || !x) throw new Error('missing device');
    expect(toHex(unwrapRecoveryKeyLocal(x.s, x.seed, fromBase64Url(record.recoveryKeyWrap), deviceId))).toBe(toHex(parseRecoveryKey(shown)));
    const dump = JSON.stringify(await db.meta.toArray());
    expect(dump).not.toContain(PASSPHRASE);
    expect(dump).not.toContain(shown.replace(/-/g, ''));
    lock();
    expect((await unlockWithPassphrase(record, PASSPHRASE)).device.deviceId).toBe(deviceId);
  });
});
