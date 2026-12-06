import { describe, expect, it } from 'vitest';
import { exportRange } from './export';

const dates = ['2026-12-02', '2026-11-20', '2026-12-04'];
const none = { from: '', to: '' };

describe('export range', () => {
  it('covers every entry, this month, or a custom range', () => {
    expect(exportRange('all', dates, '2026-12-06', none)).toEqual({ from: '2026-11-20', to: '2026-12-04' });
    expect(exportRange('month', dates, '2026-12-06', none)).toEqual({ from: '2026-12-01', to: '2026-12-06' });
    expect(exportRange('custom', dates, '2026-12-06', { from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('is null when the range is empty, inverted or has no entries', () => {
    expect(exportRange('all', [], '2026-12-06', none)).toBeNull();
    expect(exportRange('month', dates, '2027-01-06', none)).toBeNull();
    expect(exportRange('custom', dates, '2026-12-06', { from: '2026-12-05', to: '2026-12-01' })).toBeNull();
    expect(exportRange('custom', dates, '2026-12-06', { from: '2026-12-01', to: '' })).toBeNull();
  });
});
