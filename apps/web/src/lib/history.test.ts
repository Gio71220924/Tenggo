import { describe, expect, it } from 'vitest';
import type { Entry } from '@tenggo/core';
import { dayState, hasOpenInstructions, matches, monthCells, monthProgress, monthTitle, shiftMonth } from './history';

const entry: Entry = {
  schema: 1,
  date: '2026-11-30',
  loggedAt: '2026-11-30T17:42:00+07:00',
  editedAt: '2026-11-30T17:48:00+07:00',
  did: 'Retrained the scoring baseline',
  software: ['Python', 'Jupyter'],
  softwareNote: 'for the runs',
  instructions: [{ id: '3b241101-e2bb-4255-8caf-4136c566a962', from: 'Lead', text: 'Share metrics', done: false }],
};

describe('history', () => {
  it('lays out a month from Monday', () => {
    const cells = monthCells('2026-11');
    expect(cells.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-11-01']);
    expect(cells.at(-1)).toBe('2026-11-30');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(monthTitle('2026-11')).toBe('November 2026');
  });

  it('searches every written field', () => {
    for (const q of ['scoring', 'JUPYTER', 'the runs', 'metrics', 'lead', '']) expect(matches(entry, q)).toBe(true);
    expect(matches(entry, 'excel')).toBe(false);
    expect(hasOpenInstructions(entry)).toBe(true);
    expect(hasOpenInstructions({ ...entry, instructions: [] })).toBe(false);
  });

  it('marks logged and missed workdays, and counts the month so far', () => {
    const logged = new Set(['2026-11-27', '2026-11-30']);
    expect(dayState('2026-11-30', logged, '2026-12-01', '2026-11-26')).toBe('logged');
    expect(dayState('2026-11-26', logged, '2026-12-01', '2026-11-26')).toBe('missed');
    expect(dayState('2026-11-28', logged, '2026-12-01', '2026-11-26')).toBeNull();
    expect(dayState('2026-11-25', logged, '2026-12-01', '2026-11-26')).toBeNull();
    expect(dayState('2026-12-02', logged, '2026-12-01', '2026-11-26')).toBeNull();
    expect(monthProgress('2026-11', logged, '2026-11-30')).toEqual({ logged: 2, total: 21 });
  });
});
