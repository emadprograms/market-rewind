import { describe, it, expect } from 'vitest';
import { getSessionType, rthCloseMinutesEt, sessionLabelFor } from '../../src/lib/timezones';

/** ISSUES-2026-12-18 O6: regular hours end at 13:00 ET on NYSE early-close days. */
describe('early-close days', () => {
  const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

  it('knows the close for normal and half days', () => {
    expect(rthCloseMinutesEt('2026-12-24')).toBe(13 * 60);
    expect(rthCloseMinutesEt('2026-11-27')).toBe(13 * 60);
    expect(rthCloseMinutesEt('2026-12-23')).toBe(16 * 60);
  });

  it('labels 13:30 ET on Christmas Eve 2026 as post-market', () => {
    // 2026-12-24 is EST (UTC-5): 13:30 ET = 18:30Z.
    expect(getSessionType(sec('2026-12-24T18:30:00Z'))).toBe('POST');
    expect(getSessionType(sec('2026-12-24T17:59:00Z'))).toBe('RTH'); // 12:59 ET
    expect(sessionLabelFor(Date.parse('2026-12-24T18:00:00Z'))).toBe('POST'); // 13:00 ET
  });

  it('keeps 15:30 ET as regular hours on a normal day', () => {
    expect(getSessionType(sec('2026-12-23T20:30:00Z'))).toBe('RTH');
    expect(getSessionType(sec('2026-12-23T21:00:00Z'))).toBe('POST');
  });
});
