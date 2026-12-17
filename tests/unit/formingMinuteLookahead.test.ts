/**
 * FORM-LOOKAHEAD-01 regression: 1D and intraday charts must agree right after a reset/step.
 *
 * Reset and step always land the playhead exactly on a minute boundary. The 1D snapshot included
 * the 1-minute bar that STARTS at the playhead and used its open as the forming price. That open
 * is the minute's first print, still in the future (AAPL 2026-12-16: the 10:30 bar opens 325.70 at
 * 10:30:00.244, while the last print at or before 10:30:00.000 was 325.72 at 10:29:59.579). The 5m
 * chart, built from ticks, showed 325.72; the 1D candle showed 325.70 until playback crossed into
 * the next minute. Fixture below is that real tape, shifted to keep the numbers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChartData } from '../../src/hooks/useChartData';
import { aggregateDailyBucket, applyDailyTickFallback } from '../../src/hooks/useChartLifecycle';
import { getBucketTime } from '../../src/lib/dailyIndex';
import { streamingClient } from '../../src/lib/streamingClient';
import { fetchAllTicks } from '../../src/lib/tickPaging';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';
import type { MarketTick, RawBar } from '../../src/types';

vi.mock('../../src/lib/streamingClient', () => ({
  streamingClient: {
    getCandles: vi.fn(),
    getTicks: vi.fn(),
  },
}));

const DAY = '2026-12-16'; // EST: RTH 14:30-21:00 UTC
const bar = (time: string, o: number, h: number, l: number, c: number, v = 100): RawBar =>
  ({ time: `${DAY} ${time}`, open: o, high: h, low: l, close: c, volume: v, symbol: 'AAPL', session: 'REG' });
const tick = (time: string, price: number): MarketTick =>
  ({ time: `${DAY} ${time}`, price, volume: 1, symbol: 'AAPL', session: 'REG' });

const masterData: RawBar[] = [
  bar('14:30:00', 326.31, 327.14, 323.05, 326.42),
  bar('15:29:00', 326.41, 326.44, 325.7, 325.72),
  bar('15:30:00', 325.7, 325.82, 325.06, 325.06), // starts exactly at the playhead
];
const ticks: MarketTick[] = [
  tick('14:30:00.100', 326.31),
  tick('15:29:59.188', 325.7),
  tick('15:29:59.579', 325.72), // last print at or before the playhead
  tick('15:30:00.244', 325.7),  // future
  tick('15:30:00.824', 325.67), // future
];
const PLAYHEAD = isoToMs(`${DAY} 15:30:00`);

describe('FORM-LOOKAHEAD-01: forming minute never uses a bar that has not printed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(streamingClient.getCandles).mockResolvedValue([]);
    vi.mocked(streamingClient.getTicks).mockResolvedValue([]);
    useWorkspaceStore.setState({ tickers: { '0': 'AAPL' }, timeframes: { '0': '1D' }, groups: { '0': 'none' }, groupTickers: {} });
    usePlaybackStore.setState({ masterData, isPaused: true, currentTime: null, seekEpoch: 0 });
    usePlaybackStore.getState().setBufferedTicks(ticks);
    usePlaybackStore.getState().seekTickTime(PLAYHEAD);
  });

  it('paused 1D snapshot at a minute boundary closes at the last printed tick', async () => {
    const h = renderHook(() => useChartData({
      initialTicker: 'AAPL', initialTf: '1D', initialEth: false, selectedDate: DAY, isReplayMode: true,
      groupColor: 'none', tickers: ['AAPL'], chartRef: { current: null }, priceSeriesRef: { current: null }, id: 0,
    }));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const daily = h.result.current.chartData.at(-1)!;
    expect(daily.close).toBe(325.72);   // not 325.70, the 10:30 bar's open
    expect(daily.open).toBe(326.31);
    expect(daily.high).toBe(327.14);
    expect(daily.low).toBe(323.05);
    h.unmount();
  });

  it('live aggregation at a minute boundary ignores the forming bar and its open', () => {
    const bucket = getBucketTime(PLAYHEAD, '1D');
    const agg = aggregateDailyBucket({ current: null }, masterData, 'AAPL', 'AAPL', bucket, PLAYHEAD, false, ticks);
    expect(agg.lastBarClose).toBe(325.72);
    expect(agg.formingMinuteVol).toBe(0);
    expect(agg.maxHigh).toBe(327.14);
  });

  it('live aggregation mid-minute closes at the LATEST forming tick, not the earliest', () => {
    const evalMs = isoToMs(`${DAY} 15:30:00.900`);
    const bucket = getBucketTime(evalMs, '1D');
    const agg = aggregateDailyBucket({ current: null }, masterData, 'AAPL', 'AAPL', bucket, evalMs, false, ticks);
    expect(agg.lastBarClose).toBe(325.67);
    expect(agg.formingMinuteVol).toBe(2);
    expect(agg.minLow).toBe(323.05);
    const out = applyDailyTickFallback(agg, ticks[4], 1, ticks, false);
    expect(out.lastBarClose).toBe(325.67);
  });
});

describe('synthesized ticks get a truthful session label', () => {
  it('a premarket synthesized tick from a sessionless bar is not labeled REG', () => {
    usePlaybackStore.setState({
      masterData: [{ time: `${DAY} 14:10:00`, open: 10, high: 10, low: 10, close: 10, volume: 1, symbol: 'AAPL', session: '' }],
      bufferedTicks: [], ticksBySymbol: {}, latestTickBySymbol: {},
    });
    usePlaybackStore.getState().seekTickTime(isoToMs(`${DAY} 14:10:30`)); // 09:10:30 ET
    expect(usePlaybackStore.getState().currentTick?.session).toBe('PRE');
  });
});

describe('fetchAllTicks pages past the 100k server cap', () => {
  it('requests successive offsets until a short page', async () => {
    const page = (n: number, start: number) =>
      Array.from({ length: n }, (_, i) => tick(`15:00:00.${String(start + i).padStart(3, '0')}`, 1));
    vi.mocked(streamingClient.getTicks)
      .mockResolvedValueOnce(page(3, 0))
      .mockResolvedValueOnce(page(3, 3))
      .mockResolvedValueOnce(page(1, 6));
    const all = await fetchAllTicks('AAPL', { startTime: 'a', endTime: 'b', pageSize: 3 });
    expect(all).toHaveLength(7);
    const offsets = vi.mocked(streamingClient.getTicks).mock.calls.map((c) => c[1]?.offset);
    expect(offsets).toEqual([0, 3, 6]);
  });
});
