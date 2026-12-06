// The editable form of an entry, and how it becomes payload schema v1.
import type { Entry } from '@tenggo/core';

export interface DraftInstruction {
  id: string;
  from: string | null;
  text: string;
  done: boolean;
}

export interface Draft {
  did: string;
  software: string[];
  softwareNote: string;
  instructions: DraftInstruction[];
}

export const emptyDraft = (): Draft => ({ did: '', software: [], softwareNote: '', instructions: [] });

export const draftFrom = (e: Entry): Draft => ({
  did: e.did,
  software: [...e.software],
  softwareNote: e.softwareNote ?? '',
  instructions: e.instructions.map((i) => ({ ...i })),
});

/** Blank instruction rows are dropped; a blank "What for" is null (payload schema v1). */
export const toEntry = (d: Draft, date: string, loggedAt: string, editedAt: string): Entry => ({
  schema: 1,
  date,
  loggedAt,
  editedAt,
  did: d.did,
  software: [...d.software],
  softwareNote: d.softwareNote.trim() ? d.softwareNote : null,
  instructions: d.instructions.filter((i) => i.text.trim()).map((i) => ({ ...i })),
});

/** How many of the three questions have an answer. */
export const answered = (d: Draft) => [d.did.trim() !== '', d.software.length > 0, d.instructions.some((i) => i.text.trim() !== '')].filter(Boolean).length;
