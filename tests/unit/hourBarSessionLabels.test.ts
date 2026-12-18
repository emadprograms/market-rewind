import { describe, it, expect } from 'vitest';
import { sessionLabelForSpan } from '../../src/lib/timezones';

/** ISSUES-2026-12-18 O3: 1H bars get their session from the wall clock, not the harvester's 'REG'. */
describe('session label for a bar span', () => {
  const H = 3_600_000;
  // 2026-10-22 is EDT (UTC-4).
  it('labels an all-pre-market hour PRE', () => {
    expect(sessionLabelForSpan(Date.parse('2026-10-22T09:00:00Z'), H)).toBe('PRE'); // 05:00 ET
  });
  it('labels the 09:00 ET hour as mixed', () => {
    expect(sessionLabelForSpan(Date.parse('2026-10-22T13:00:00Z'), H)).toBe('PRE, REG');
  });
  it('labels a regular-hours hour REG', () => {
    expect(sessionLabelForSpan(Date.parse('2026-10-22T14:00:00Z'), H)).toBe('REG');
  });
  it('labels an after-hours hour POST', () => {
    expect(sessionLabelForSpan(Date.parse('2026-10-22T21:00:00Z'), H)).toBe('POST'); // 17:00 ET
  });
});
