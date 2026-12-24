/**
 * Guards for the session-loader / store optimizations:
 *   - one loader commits bars + ticks and seeks once; tick-load failures are surfaced
 *   - per-symbol tapes are merged (not flat().sort() with a Date parse per comparison)
 *   - addTicks / addSymbolTicks merge sorted runs and keep the cursor correct
 *   - tick-mode step-back / index seek find each symbol's latest tick by scanning backwards
 *   - a 1D chart on a non-session ticker aggregates its own 1-minute bars
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useMarketSimulator, mergeTickLists } from '../../src/hooks/useMarketSimulator';
import { aggregateDailyBucket } from '../../src/hooks/useChartLifecycle';
import { getBucketTime } from '../../src/lib/dailyIndex';
import { streamingClient } from '../../src/lib/streamingClient';
import { fetchAllTicks, fetchSessionTicks } from '../../src/lib/tickPaging';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';
import type { MarketTick, RawBar } from '../../src/types';

vi.mock('../../src/lib/streamingClient', () => ({
  streamingClient: { getCandles: vi.fn(), getTicks: vi.fn() },
}));

const DAY = '2026-12-16'; // EST: RTH 14:30-21:00 UTC
const t = (time: string, price: number, symbol: string): MarketTick =>
  ({ time: `${DAY} ${time}`, price, volume: 1, symbol, session: 'REG' });
const bar = (time: string, o: number, h: number, l: number, c: number, symbol: string): RawBar =>
  ({ time: `${DAY} ${time}`, open: o, high: h, low: l, close: c, volume: 10, symbol, session: 'REG' });
const convert = (d: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${d} ${String(h + 5).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
};

beforeEach(() => {
  vi.clearAllMocks();
  usePlaybackStore.getState().reset();
  usePlaybackStore.setState({ masterData: [], seekEpoch: 0 });
  useWorkspaceStore.setState({ tickers: { '0': 'AAPL', '1': 'NVDA' }, groups: {}, groupTickers: {} });
});

describe('mergeTickLists', () => {
  it('merges sorted per-symbol tapes into one time-ordered tape, keeping every tick', () => {
    const a = [t('14:30:00.100', 1, 'AAPL'), t('14:30:00.300', 2, 'AAPL'), t('14:30:00.500', 3, 'AAPL')];
    const b = [t('14:30:00.200', 10, 'NVDA'), t('14:30:00.300', 20, 'NVDA'), t('14:30:00.900', 30, 'NVDA')];
    const c = [t('14:30:00.050', 100, 'TSLA')];
    const merged = mergeTickLists([a, b, c, []]);
    expect(merged.map((x) => x.price)).toEqual([100, 1, 10, 2, 20, 3, 30]);
  });

  it('sorts a list that arrives unsorted', () => {
    const merged = mergeTickLists([[t('14:30:02', 2, 'A'), t('14:30:01', 1, 'A')]]);
    expect(merged.map((x) => x.price)).toEqual([1, 2]);
  });
});

describe('store merges', () => {
  it('addSymbolTicks interleaves a new symbol and keeps the cursor on the same tick', () => {
    const aapl = [t('14:30:01', 1, 'AAPL'), t('14:30:03', 3, 'AAPL'), t('14:30:05', 5, 'AAPL')];
    usePlaybackStore.getState().setBufferedTicks(aapl);
    usePlaybackStore.getState().seekTickTime(isoToMs(`${DAY} 14:30:03.500`));
    const cursorTick = usePlaybackStore.getState().currentTick;

    usePlaybackStore.getState().addSymbolTicks('NVDA', [t('14:30:04', 40, 'NVDA'), t('14:30:02', 20, 'NVDA')]);
    const s = usePlaybackStore.getState();
    expect(s.bufferedTicks.map((x) => x.price)).toEqual([1, 20, 3, 40, 5]);
    expect(s.ticksBySymbol.NVDA.map((x) => x.price)).toEqual([20, 40]);
    expect(s.bufferedTicks[s.currentTickIndex]).toBe(cursorTick);
    expect(s.latestTickBySymbol.NVDA.price).toBe(20); // last NVDA tick <= 14:30:03.5
  });

  it('addTicks merges into the buffer and each affected symbol only', () => {
    usePlaybackStore.getState().setBufferedTicks([t('14:30:01', 1, 'AAPL'), t('14:30:05', 5, 'AAPL')]);
    const before = usePlaybackStore.getState().ticksBySymbol.AAPL;
    usePlaybackStore.getState().addTicks([t('14:30:03', 30, 'NVDA')]);
    const s = usePlaybackStore.getState();
    expect(s.bufferedTicks.map((x) => x.price)).toEqual([1, 30, 5]);
    expect(s.ticksBySymbol.AAPL).toBe(before); // untouched symbol keeps its array
    expect(s.ticksBySymbol.NVDA.map((x) => x.price)).toEqual([30]);
  });

  it('seekTickIndex reports each symbol\'s latest tick at or before the index', () => {
    usePlaybackStore.getState().setBufferedTicks([
      t('14:30:01', 1, 'AAPL'), t('14:30:02', 20, 'NVDA'), t('14:30:03', 3, 'AAPL'), t('14:30:04', 40, 'NVDA'),
    ]);
    usePlaybackStore.getState().seekTickIndex(2);
    const latest = usePlaybackStore.getState().latestTickBySymbol;
    expect(latest.AAPL.price).toBe(3);
    expect(latest.NVDA.price).toBe(20);
  });
});

describe('fetchAllTicks failure', () => {
  it('rejects when a page fails, instead of returning an empty tape', async () => {
    vi.mocked(streamingClient.getTicks).mockRejectedValueOnce(new Error('timeout'));
    await expect(fetchAllTicks('AAPL', { startTime: 'a', endTime: 'b' })).rejects.toThrow('timeout');
  });
});

describe('fetchSessionTicks: the price at the moment the replay opens', () => {
  const range = { startTime: `${DAY} 14:10:00`, endTime: `${DAY} 23:59:59` };
  const tape = [t('14:10:01', 10), t('14:10:05', 11)];
  const answer = (before: MarketTick[] | Error, main = tape) =>
    vi.mocked(streamingClient.getTicks).mockImplementation(async (_s, o) => {
      if (o?.direction !== 'desc') return main;
      if (before instanceof Error) throw before;
      return before;
    });

  it('leads the tape with the last tick before the start', async () => {
    answer([t('14:09:59', 9)]);
    expect((await fetchSessionTicks('AAPL', range)).map((x) => x.price)).toEqual([9, 10, 11]);
  });
  it('never repeats a tick that lies on the start itself', async () => {
    answer([t('14:10:00', 9)], [t('14:10:00', 9), ...tape]);
    expect((await fetchSessionTicks('AAPL', range)).map((x) => x.price)).toEqual([9, 10, 11]);
  });
  it('keeps the tape when that one tick fails to load, and an empty day empty', async () => {
    answer(new Error('timeout'));
    expect(await fetchSessionTicks('AAPL', range)).toEqual(tape);
    answer([t('14:09:59', 9)], []);
    expect(await fetchSessionTicks('AAPL', range)).toEqual([]);
  });
});

describe('useMarketSimulator session loader', () => {
  it('commits bars for every symbol and the merged tape, and records failed tapes', async () => {
    vi.mocked(streamingClient.getCandles).mockImplementation(async (sym) => [bar('14:30:00', 1, 1, 1, 1, sym.toUpperCase())]);
    vi.mocked(streamingClient.getTicks).mockImplementation(async (sym) => {
      if (sym === 'NVDA') throw new Error('timeout');
      return [t('14:31:00', 7, 'AAPL')];
    });
    renderHook(() => useMarketSimulator(true, 'AAPL', DAY, '09:30', convert));
    await waitFor(() => expect(usePlaybackStore.getState().isLoadingTicks).toBe(false));
    await act(async () => { await Promise.resolve(); });

    const s = usePlaybackStore.getState();
    expect(Object.keys(s.barsBySymbol).sort()).toEqual(['AAPL', 'NVDA']);
    expect(s.masterData[0].symbol).toBe('AAPL');
    expect(s.bufferedTicks).toHaveLength(1);
    expect(s.tickLoadErrors).toEqual(['NVDA']);
    expect(s.currentTime).toBe(isoToMs(`${DAY} 14:30:00`));
  });
});

describe('1D constituents for a non-session ticker', () => {
  it('aggregates the chart ticker\'s own completed minutes, not just the forming minute', () => {
    const nvdaBars = [bar('14:30:00', 100, 110, 95, 105, 'NVDA'), bar('14:31:00', 105, 120, 104, 118, 'NVDA')];
    const nvdaTicks = [t('14:32:00.500', 119, 'NVDA')];
    const evalMs = isoToMs(`${DAY} 14:32:01`);
    const agg = aggregateDailyBucket({ current: null }, nvdaBars, 'NVDA', 'NVDA', getBucketTime(evalMs, '1D'), evalMs, false, nvdaTicks);
    expect(agg.firstBarOpen).toBe(100);
    expect(agg.maxHigh).toBe(120);
    expect(agg.minLow).toBe(95);
    expect(agg.lastBarClose).toBe(119);
  });
});
