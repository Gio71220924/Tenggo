// Dates, the entry draft, and same-day merging on the web.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  base64UrlNoPad,
  deriveDeviceKeys,
  derivePassphraseKeys,
  generateDeviceSeed,
  generateVaultKey,
  loadSodium,
  parseEntry,
  sealVaultKey,
  wrapDeviceSeed,
} from '@tenggo/core';
import { addDays, isWorkday, longDay, narrowWeekday, timeOf, weekOf } from './dates';
import { TenggoDb } from './db';
import { loadDiary, mergeDuplicateDays, saveEntry } from './diary';
import { answered, draftFrom, emptyDraft, toEntry } from './draft';
import { lock, unlockWithPassphrase } from './session';

afterEach(() => lock());

describe('dates', () => {
  it('formats and walks days', () => {
    expect(longDay('2026-12-01')).toBe('Tuesday, 1 December');
    expect(narrowWeekday('2026-12-01')).toBe('T');
    expect(timeOf('2026-12-01T17:42:00+07:00')).toBe('17:42');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekOf('2026-12-03')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect([isWorkday('2026-12-04'), isWorkday('2026-12-05'), isWorkday('2026-12-06')]).toEqual([true, false, false]);
  });
});

describe('draft', () => {
  it('drops blank instruction rows, nulls a blank "What for", and counts answers', () => {
    const d = { ...emptyDraft(), software: ['Excel'], softwareNote: '  ', instructions: [{ id: '3b241101-e2bb-4255-8caf-4136c566a962', from: 'Lead', text: ' ', done: false }] };
    const e = parseEntry(toEntry(d, '2026-12-07', '2026-12-07T09:00:00+07:00', '2026-12-07T09:01:00+07:00'));
    expect(e.instructions).toEqual([]);
    expect(e.softwareNote).toBeNull();
    expect(answered(d)).toBe(1);
    expect(answered(draftFrom({ ...e, did: 'x', instructions: [{ id: '3b241101-e2bb-4255-8caf-4136c566a962', from: null, text: 'y', done: false }] }))).toBe(3);
  });
});

describe('same-day entries', () => {
  it('merge into the older one, and the newer is tombstoned (decision 10)', async () => {
    const s = await loadSodium();
    const salt = s.randombytes_buf(16);
    const params = { opslimit: 3, memlimit: 64 * 1024 * 1024 };
    const seed = generateDeviceSeed(s);
    const deviceId = crypto.randomUUID();
    const record = {
      accountId: crypto.randomUUID(),
      deviceId,
      email: 'gio@example.com',
      kdfSalt: base64UrlNoPad(salt),
      kdfParams: params,
      seedWrap: base64UrlNoPad(wrapDeviceSeed(s, derivePassphraseKeys(s, 'pass phrase words', salt, params).kek, seed, deviceId)),
      prfSeedWrap: null,
      credentialId: null,
      vkSeal: base64UrlNoPad(sealVaultKey(s, generateVaultKey(s), deriveDeviceKeys(s, seed).box.publicKey)),
      vkVersion: 1,
      recoveryKeyWrap: null,
    };
    const x = await unlockWithPassphrase(record, 'pass phrase words');
    const db = new TenggoDb(`test-${crypto.randomUUID()}`);
    const day = (did: string, loggedAt: string) => toEntry({ ...emptyDraft(), did }, '2026-12-07', loggedAt, loggedAt);
    const older = await saveEntry(db, x, null, day('Morning', '2026-12-07T09:00:00+07:00'));
    await saveEntry(db, x, null, day('Evening', '2026-12-07T17:00:00+07:00'));
    expect(await mergeDuplicateDays(db, x, await loadDiary(db, x))).toBe(true);
    const after = await loadDiary(db, x);
    expect(after.entries.map((e) => [e.id, e.entry.did])).toEqual([[older, 'Evening']]);
    expect(await mergeDuplicateDays(db, x, after)).toBe(false);
  });
});
