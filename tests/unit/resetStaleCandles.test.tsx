/**
 * RESET-STALE-01 regression: "Reset to Start" right after playing must clear the played candles.
 *
 * During playback the chart is painted directly (subscriber 6) and React state is not updated per
 * frame. Reset seeks back to the session start -- the same time React last rendered before Play --
 * so useChartData set identical globalTime/latestTick values, React bailed out, effect 3 never ran,
 * and the candles painted during playback stayed on the 5m and 1D charts until a step into the next
 * minute changed globalTime. Reproduced on the real lake (AAPL 2026-12-16, start 09:30, 25x).
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useChartData } from '../../src/hooks/useChartData';
import { useChartLifecycle } from '../../src/hooks/useChartLifecycle';
import { streamingClient } from '../../src/lib/streamingClient';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';
import type { MarketTick, RawBar } from '../../src/types';

const mockPriceScale = { applyOptions: vi.fn() };
const mockTimeScale = {
  setVisibleLogicalRange: vi.fn(),
  getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 100 })),
  scrollToRealTime: vi.fn(),
  subscribeVisibleLogicalRangeChange: vi.fn(),
  unsubscribeVisibleLogicalRangeChange: vi.fn(),
};
const mockPriceSeries = {
  setData: vi.fn(), update: vi.fn(), applyOptions: vi.fn(), attachPrimitive: vi.fn(),
  data: vi.fn(() => []), createPriceLine: vi.fn(() => ({ applyOptions: vi.fn() })), removePriceLine: vi.fn(),
};
const mockVolumeSeries = {
  setData: vi.fn(), update: vi.fn(), applyOptions: vi.fn(), attachPrimitive: vi.fn(),
  priceScale: vi.fn(() => mockPriceScale),
};
const mockChart = {
  addCandlestickSeries: vi.fn(() => mockPriceSeries), addHistogramSeries: vi.fn(() => mockVolumeSeries),
  timeScale: vi.fn(() => mockTimeScale), priceScale: vi.fn(() => mockPriceScale), remove: vi.fn(),
  applyOptions: vi.fn(), subscribeClick: vi.fn(), unsubscribeClick: vi.fn(),
  subscribeCrosshairMove: vi.fn(), unsubscribeCrosshairMove: vi.fn(),
  subscribeDblClick: vi.fn(), unsubscribeDblClick: vi.fn(),
};

vi.mock('../../src/hooks/chart/useChartInit', () => ({
  useChartInit: vi.fn(() => ({
    chartRef: { current: mockChart },
    priceSeriesRef: { current: mockPriceSeries },
    volumeSeriesRef: { current: mockVolumeSeries },
    lastBarSpacingRef: { current: null },
  })),
}));
vi.mock('../../src/hooks/chart/useChartPlugins', () => ({
  useChartPlugins: vi.fn(() => ({
    shadingPluginRef: { current: null }, vpPluginRef: { current: { setData: vi.fn() } },
    rayPluginRef: { current: null }, rectPluginRef: { current: null }, tradePluginRef: { current: null },
    updateShadingConfig: vi.fn(), pluginVersion: 0,
  })),
}));
vi.mock('../../src/lib/streamingClient', () => ({
  streamingClient: { getCandles: vi.fn(), getTicks: vi.fn() },
}));

const DAY = '2026-09-22'; // EDT: 09:30 ET = 13:30 UTC
const ms = (t: string) => Date.parse(t.replace(' ', 'T') + 'Z');
const START = ms(`${DAY} 13:30:00`);
const history: RawBar[] = [
  { time: `${DAY} 13:20:00`, open: 100, high: 100, low: 100, close: 100, volume: 5, session: 'PRE' },
  { time: `${DAY} 13:25:00`, open: 100, high: 101, low: 99, close: 100, volume: 5, session: 'PRE' },
];
// First regular-session print is half a second AFTER the 09:30:00 start.
const ticks: MarketTick[] = Array.from({ length: 150 }, (_, i) => ({
  time: new Date(START + 500 + i * 1000).toISOString().replace('T', ' ').slice(0, 23),
  price: 110 + i / 10, volume: 1, symbol: 'TSLA', session: 'REG',
}));

const lifecycleParams = {
  chartContainerRef: { current: document.createElement('div') }, showVP: false, isReplayMode: true,
  isDrawingMode: false, drawType: 'ray' as const, rectAnchor: null, setRectAnchor: vi.fn(), ghostPoint: null,
  setGhostPoint: vi.fn(), drawings: { rays: [], rects: [] }, onUpdateDrawings: vi.fn(),
  chartRef: { current: mockChart as any }, priceSeriesRef: { current: mockPriceSeries as any },
};

describe('RESET-STALE-01: reset after playing rebuilds the chart from the snapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Hydration is committed in a rAF callback; run it on a macrotask so the test can await it.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
    vi.mocked(streamingClient.getCandles).mockResolvedValue(history);
    vi.mocked(streamingClient.getTicks).mockResolvedValue([]);
    useWorkspaceStore.setState({ tickers: { '0': 'TSLA' }, timeframes: { '0': '5min' }, groups: { '0': 'none' }, groupTickers: {} });
    usePlaybackStore.getState().reset();
    usePlaybackStore.setState({ masterData: [], isPaused: true, playbackSpeed: 1 });
    usePlaybackStore.getState().setBufferedTicks(ticks);
    usePlaybackStore.getState().seekTickTime(START);
  });

  it('clears candles painted during playback when Reset lands on the time React last rendered', async () => {
    const h = renderHook(() => {
      const data = useChartData({
        initialTicker: 'TSLA', initialTf: '5min', initialEth: true, selectedDate: DAY, isReplayMode: true,
        groupColor: 'none', tickers: ['TSLA'], chartRef: { current: null }, priceSeriesRef: { current: null }, id: 0,
      });
      const lc = useChartLifecycle({
        ...lifecycleParams, ticker: 'TSLA', timeframe: '5min', showEth: true,
        chartData: data.chartData, localMasterData: data.localMasterData,
        isLoadingHistory: data.isLoadingHistory, pendingHistoryPrependRef: data.pendingHistoryPrependRef,
      });
      return { ...data, isHydrated: lc.isHydrated };
    });
    await waitFor(() => expect(h.result.current.isHydrated).toBe(true));

    // Paused at 09:30:00.000: nothing has printed in the 13:30 bucket yet.
    const bucket1330 = START / 1000;
    expect(h.result.current.chartData.some((b) => ms(b.time) >= START)).toBe(false);

    // Play two minutes: subscriber 6 paints the 13:30 bucket directly on the series.
    act(() => usePlaybackStore.getState().setPaused(false));
    act(() => usePlaybackStore.getState().advanceSimulationTime(START + 120_000));
    expect(mockPriceSeries.update.mock.calls.some((c) => c[0].time === bucket1330)).toBe(true);

    // Reset to Start (useMarketSimulator.handleResetToOpen): pause, then seek to the start.
    const setDataCallsBefore = mockPriceSeries.setData.mock.calls.length;
    act(() => {
      usePlaybackStore.getState().setPaused(true);
      usePlaybackStore.getState().seekTickTime(START);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    // The series was rebuilt, and the rebuild carries nothing at or after the playhead.
    expect(mockPriceSeries.setData.mock.calls.length).toBeGreaterThan(setDataCallsBefore);
    const rebuilt = mockPriceSeries.setData.mock.calls.at(-1)![0] as Array<{ time: number }>;
    expect(rebuilt.some((b) => b.time >= bucket1330)).toBe(false);
    h.unmount();
  });
});
