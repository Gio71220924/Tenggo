// Payload schema v1 (decisions 4 to 7).
import { beforeAll, describe, expect, it } from 'vitest';
import V from '../../../docs/crypto/test-vectors.json';
import {
  canonicalJson,
  isEmptyEntry,
  loadSodium,
  newInstructionId,
  parseAppList,
  parseDayOff,
  parseEntry,
  type Sodium,
} from '../src/index';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const base = {
  schema: 1,
  date: '2026-11-30',
  loggedAt: '2026-11-30T17:42:00+07:00',
  editedAt: '2026-11-30T17:48:00+07:00',
  did: 'Retrained the scoring baseline.',
  software: ['Python'],
  softwareNote: null,
  instructions: [],
};
const instruction = { id: '3b241101-e2bb-4255-8caf-4136c566a962', from: 'Lead', text: 'Share the metrics', done: false };

let s: Sodium;
beforeAll(async () => {
  s = await loadSodium();
});

describe('entry', () => {
  it('accepts the test vector payload unchanged', () => {
    const payload = JSON.parse(V.itemEncryption.plaintext);
    expect(parseEntry(payload)).toEqual(payload);
  });

  it('makes instructions always a list', () => {
    const missing: Record<string, unknown> = { ...base };
    delete missing.instructions;
    expect(parseEntry(missing).instructions).toEqual([]);
    expect(parseEntry({ ...base, instructions: null }).instructions).toEqual([]);
    expect(parseEntry({ ...base, instructions: [instruction] }).instructions).toEqual([instruction]);
  });

  it('makes softwareNote null when blank', () => {
    expect(parseEntry({ ...base, softwareNote: '' }).softwareNote).toBeNull();
    expect(parseEntry({ ...base, softwareNote: '  \n' }).softwareNote).toBeNull();
    expect(parseEntry({ ...base, softwareNote: undefined }).softwareNote).toBeNull();
    expect(parseEntry({ ...base, softwareNote: 'Jupyter for the runs' }).softwareNote).toBe('Jupyter for the runs');
  });

  it('allows an empty did, an empty software list and a null from', () => {
    const entry = parseEntry({ ...base, did: '', software: [], instructions: [{ ...instruction, from: null }] });
    expect(entry.did).toBe('');
    expect(entry.software).toEqual([]);
    expect(entry.instructions[0]?.from).toBeNull();
  });

  it('requires UUID v4 instruction ids', () => {
    expect(() => parseEntry({ ...base, instructions: [{ ...instruction, id: 'b1f4' }] })).toThrow();
    expect(() => parseEntry({ ...base, instructions: [{ ...instruction, id: '3b241101-e2bb-1255-8caf-4136c566a962' }] })).toThrow();
  });

  it('rejects bad dates and times without an offset', () => {
    for (const date of ['2026-02-30', '2026-2-3', '30-11-2026']) expect(() => parseEntry({ ...base, date })).toThrow();
    expect(() => parseEntry({ ...base, loggedAt: '2026-11-30T17:42:00' })).toThrow();
    expect(() => parseEntry({ ...base, editedAt: 'yesterday' })).toThrow();
  });

  it('rejects other schema versions, unknown fields and wrong types', () => {
    expect(() => parseEntry({ ...base, schema: 2 })).toThrow();
    expect(() => parseEntry({ ...base, mood: 'good' })).toThrow();
    expect(() => parseEntry({ ...base, did: 5 })).toThrow();
    expect(() => parseEntry({ ...base, instructions: [{ ...instruction, done: 'no' }] })).toThrow();
  });
});

describe('app_list and day_off', () => {
  it('app_list is {schema, editedAt, apps}', () => {
    const list = { schema: 1, editedAt: '2026-11-30T17:48:00+07:00', apps: ['Python', 'VS Code'] };
    expect(parseAppList(list)).toEqual(list);
    expect(() => parseAppList({ schema: 1, apps: [] })).toThrow();
  });

  it('day_off is {schema, date, createdAt}', () => {
    const off = { schema: 1, date: '2026-12-01', createdAt: '2026-12-01T17:30:00+07:00' };
    expect(parseDayOff(off)).toEqual(off);
    expect(() => parseDayOff({ ...off, date: '2026-13-01' })).toThrow();
  });
});

describe('helpers', () => {
  it('new instruction ids are unique UUID v4', () => {
    const ids = Array.from({ length: 100 }, () => newInstructionId(s));
    for (const id of ids) expect(id).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(100);
  });

  it('an entry is empty while did, software and instructions are all empty', () => {
    const empty = parseEntry({ ...base, did: '', software: [] });
    expect(isEmptyEntry(empty)).toBe(true);
    expect(isEmptyEntry({ ...empty, did: '  \n' })).toBe(true);
    expect(isEmptyEntry({ ...empty, did: 'x' })).toBe(false);
    expect(isEmptyEntry({ ...empty, software: ['Excel'] })).toBe(false);
    expect(isEmptyEntry({ ...empty, instructions: [instruction] })).toBe(false);
  });

  it('canonical JSON sorts keys at every level and has no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { f: 1, e: 'x y' }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"e":"x y","f":1}]},"b":1}');
  });
});
