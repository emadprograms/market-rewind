import { describe, it, expect } from 'vitest';
import { initialCandleLimit } from '../../src/hooks/useChartData';

/** ISSUES-2026-12-18 O4: load fewer bars, but never fewer than one full day of the chosen timeframe. */
describe('initial candle load size', () => {
  it('still covers a full 04:00-20:00 day of 1m bars', () => {
    expect(initialCandleLimit('1min')).toBeGreaterThanOrEqual(960);
    expect(initialCandleLimit('1min')).toBeLessThan(1500);
  });

  it('loads about 500 bars for 5m and longer', () => {
    for (const tf of ['5min', '15min', '30min', '1H', '1D'] as const) {
      expect(initialCandleLimit(tf)).toBe(500);
    }
  });

  it('never loads more than before', () => {
    expect(initialCandleLimit('1s')).toBe(1500);
  });
});
