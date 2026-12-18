/**
 * Guards for the per-frame render-churn fixes:
 *   - cached Intl formatters produce exactly what Date#toLocale*String produced
 *   - the ET offset is cached per date and still DST-correct
 *   - a quote-only playback frame does not bump the account's entity revision, and keeps the
 *     totals object identical, so App and every ChartUnit skip the render
 *   - a fill does bump the entity revision
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { formatDate } from '../../src/lib/dateFormat';
import { getEtUtcOffsetHours, getUtcTimeFromEt } from '../../src/lib/timezones';
import { useAccountPlaybackSync } from '../../src/hooks/useAccountPlaybackSync';
import { useAccountStore } from '../../src/store/useAccountStore';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import { BTCUSD_RULES, trainingProfile } from '../../src/lib/orderSimulator/profiles';
import type { Quote } from '../../src/lib/orderSimulator/types';

describe('cached date formatting', () => {
  const instants = [Date.UTC(2026, 11, 17, 14, 30, 5), Date.UTC(2026, 6, 1, 3, 4, 59), Date.UTC(2026, 2, 8, 7, 0, 0)];
  const cases: Array<[string, Intl.DateTimeFormatOptions]> = [
    ['en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }],
    ['en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }],
    ['en-US', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false }],
    ['en-CA', { timeZone: 'America/New_York' }],
  ];
  it('matches toLocaleString / toLocaleDateString for every option set used in the app', () => {
    for (const ms of instants) {
      for (const [locale, opts] of cases) {
        const expected = 'hour' in opts || 'month' in opts
          ? new Date(ms).toLocaleString(locale, opts)
          : new Date(ms).toLocaleDateString(locale, opts);
        expect(formatDate(ms, locale, opts)).toBe(expected);
      }
    }
  });
});

describe('ET offset cache', () => {
  it('is 5h in winter, 4h in summer, and getUtcTimeFromEt uses it', () => {
    expect(getEtUtcOffsetHours('2026-12-17')).toBe(5);
    expect(getEtUtcOffsetHours('2026-07-01')).toBe(4);
    expect(getUtcTimeFromEt('2026-12-17', '09:30')).toBe('2026-12-17 14:30:00');
    expect(getUtcTimeFromEt('2026-07-01', '09:30')).toBe('2026-07-01 13:30:00');
  });
});

const SYMBOL = 'BTCUSD';
const tape = (): Quote[] => Array.from({ length: 30 }, (_, i) => {
  const bid = Math.round((100 + i * 0.1) * 100) / 100;
  return { symbol: SYMBOL, bid, ask: Math.round((bid + 0.5) * 100) / 100, replayMs: i * 1_000, seq: i + 1 };
});
function Harness() { useAccountPlaybackSync(); return null; }
const playheadTo = (ms: number) => act(() => {
  usePlaybackStore.setState({ currentTime: ms, currentTickIndex: Math.floor(ms / 1000), isPaused: false });
});

describe('account publishes without per-frame entity churn', () => {
  beforeEach(() => {
    useAccountStore.getState().configure({ instruments: [BTCUSD_RULES], profile: trainingProfile(), sessionId: 'churn-test' });
    useAccountStore.getState().registerTape(SYMBOL, tape());
    usePlaybackStore.setState({ currentTime: 0, currentTickIndex: 0, currentTick: null, bufferedTicks: [], isPaused: true, seekEpoch: 0 });
  });

  it('a quote-only frame publishes the new quote but leaves entities and totals untouched', () => {
    render(<Harness />);
    playheadTo(2_000);
    const before = useAccountStore.getState();
    playheadTo(3_000); // crosses one quote, no orders exist

    const after = useAccountStore.getState();
    expect(after.revision).toBeGreaterThan(before.revision);          // the quote was published
    expect(after.state.lastQuoteBySymbol[SYMBOL].bid).toBe(100.3);
    expect(after.entityRevision).toBe(before.entityRevision);       // no entity reader re-renders
    expect(after.totals).toBe(before.totals);                       // App's totals selector is stable
  });

  it('a fill bumps the entity revision', () => {
    render(<Harness />);
    const before = useAccountStore.getState().entityRevision;
    useAccountStore.getState().openPosition({ symbol: SYMBOL, side: 'BUY', type: 'MARKET', size: 1 });
    playheadTo(5_000);
    const after = useAccountStore.getState();
    expect(after.state.fills.length).toBeGreaterThan(0);
    expect(after.entityRevision).toBeGreaterThan(before);
  });
});
