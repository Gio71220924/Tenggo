// Payload schema v1: what sits inside an item's ciphertext. docs/decisions.md 4 to 7.
import { z } from 'zod';
import { toHex } from './bytes';
import type { Sodium } from './sodium';

export interface Instruction {
  /** UUID v4 (decision 4). */
  id: string;
  from: string | null;
  text: string;
  done: boolean;
}

export interface Entry {
  schema: 1;
  /** YYYY-MM-DD, the workday this entry is for. */
  date: string;
  /** ISO 8601 with offset. */
  loggedAt: string;
  editedAt: string;
  did: string;
  software: string[];
  /** null when blank. */
  softwareNote: string | null;
  /** Always a list, empty when there are none. */
  instructions: Instruction[];
}

export interface AppList {
  schema: 1;
  editedAt: string;
  apps: string[];
}

export interface DayOff {
  schema: 1;
  date: string;
  createdAt: string;
}

const isRealDate = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate, 'Not a calendar date');
const isoDateTime = z.iso.datetime({ offset: true });
const blankToNull = (v: string | null | undefined) => (v == null || v.trim() === '' ? null : v);

const InstructionSchema = z.strictObject({
  id: z.uuidv4(),
  from: z.string().nullable(),
  text: z.string(),
  done: z.boolean(),
});

const EntrySchema = z.strictObject({
  schema: z.literal(1),
  date: isoDate,
  loggedAt: isoDateTime,
  editedAt: isoDateTime,
  did: z.string(),
  software: z.array(z.string()),
  softwareNote: z.string().nullish().transform(blankToNull),
  instructions: z.array(InstructionSchema).nullish().transform((v) => v ?? []),
});

const AppListSchema = z.strictObject({ schema: z.literal(1), editedAt: isoDateTime, apps: z.array(z.string()) });
const DayOffSchema = z.strictObject({ schema: z.literal(1), date: isoDate, createdAt: isoDateTime });

/** Validate a decrypted `entry` payload. Throws on anything outside schema v1. */
export const parseEntry = (value: unknown): Entry => EntrySchema.parse(value);
export const parseAppList = (value: unknown): AppList => AppListSchema.parse(value);
export const parseDayOff = (value: unknown): DayOff => DayOffSchema.parse(value);

/** UUID v4 from libsodium's random source (works the same on web and iPhone). */
export function newInstructionId(s: Sodium): string {
  const b = s.randombytes_buf(16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Decision 7: autosave creates or syncs nothing while all three answers are empty. */
export const isEmptyEntry = (e: Entry) => e.did.trim() === '' && e.software.length === 0 && e.instructions.length === 0;

/** JSON with keys sorted at every level and no whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
