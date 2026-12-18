/**
 * WRITE-30FPS-01: live chart-series writes are limited to one per CHART_WRITE_INTERVAL_MS.
 *
 * Every series.update() makes lightweight-charts rebuild that series' renderer items for every bar
 * on its next paint; with a price and a volume series per chart, that dominated a 4-chart playback
 * profile. The candle is still computed every frame, only the writes are spaced. These tests run at
 * the real interval (the shared setup disables it for candle-value suites) and check the throttle
 * never loses, reorders or resurrects a candle.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useChartLifecycle, CHART_WRITE_INTERVAL_MS } from '../../src/hooks/useChartLifecycle';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';

const mockPriceScale = { applyOptions: vi.fn() };
const mockTimeScale = {
  setVisibleLogicalRange: vi.fn(), getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 100 })),
  scrollToRealTime: vi.fn(), subscribeVisibleLogicalRangeChange: vi.fn(),
};
const mockPriceSeries = {
  setData: vi.fn(), update: vi.fn(), applyOptions: vi.fn(), attachPrimitive: vi.fn(),
  data: vi.fn(() => []), createPriceLine: vi.fn(), removePriceLine: vi.fn(),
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
    chartRef: { current: mockChart }, priceSeriesRef: { current: mockPriceSeries },
    volumeSeriesRef: { current: mockVolumeSeries }, lastBarSpacingRef: { current: null },
  })),
}));
vi.mock('../../src/hooks/chart/useChartPlugins', () => ({
  useChartPlugins: vi.fn(() => ({
    shadingPluginRef: { current: null }, vpPluginRef: { current: { setData: vi.fn() } },
    rayPluginRef: { current: null }, rectPluginRef: { current: null }, tradePluginRef: { current: null },
    updateShadingConfig: vi.fn(), pluginVersion: 0,
  })),
}));

const ms = (t: string) => Date.parse(t.replace(' ', 'T') + 'Z');
const START = ms('2026-09-22 13:30:00');
// One print every 100ms of market time, rising by 0.01: frame N (100ms of market time each) adds one.
const ticks = Array.from({ length: 4000 }, (_, i) => ({
  time: new Date(START + 100 + i * 100).toISOString().replace('T', ' ').slice(0, 23),
  price: 100 + i / 100, volume: 1, symbol: 'TSLA', session: 'REG',
}));
const history = [{ time: '2026-09-22 13:25:00', open: 99, high: 99, low: 99, close: 99, volume: 1, session: 'REG' }];

const params = {
  chartContainerRef: { current: document.createElement('div') }, ticker: 'TSLA', timeframe: '5min' as const,
  showEth: true, showVP: false, localMasterData: [], isReplayMode: true, isLoadingHistory: false,
  pendingHistoryPrependRef: { current: null }, isDrawingMode: false, drawType: 'ray' as const,
  rectAnchor: null, setRectAnchor: vi.fn(), ghostPoint: null, setGhostPoint: vi.fn(),
  drawings: { rays: [], rects: [] }, onUpdateDrawings: vi.fn(), chartRef: { current: mockChart as any },
  priceSeriesRef: { current: mockPriceSeries as any }, chartData: history as any,
};

let market = START;
/** One 60Hz frame: 16ms of wall time, 100ms of market time (a fast replay). */
function frame(marketStepMs = 100) {
  market += marketStepMs;
  act(() => {
    vi.advanceTimersByTime(16);
    usePlaybackStore.getState().advanceSimulationTime(market);
  });
}
const lastWrite = () => mockPriceSeries.update.mock.calls.at(-1)?.[0];

beforeEach(async () => {
  (globalThis as any).__MR_CHART_WRITE_INTERVAL_MS = undefined; // the real interval
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame'] });
  vi.clearAllMocks();
  usePlaybackStore.getState().reset();
  usePlaybackStore.setState({ masterData: [], isPaused: true });
  usePlaybackStore.getState().setBufferedTicks(ticks as any);
  usePlaybackStore.getState().seekTickTime(START);
  market = START;
});
afterEach(() => {
  vi.useRealTimers();
  (globalThis as any).__MR_CHART_WRITE_INTERVAL_MS = 0;
});

async function mountPlaying() {
  const hook = renderHook(() => useChartLifecycle(params));
  await act(async () => { vi.advanceTimersByTime(50); });
  expect(hook.result.current.isHydrated).toBe(true);
  act(() => usePlaybackStore.getState().setPaused(false));
  mockPriceSeries.update.mockClear();
  return hook;
}

describe('WRITE-30FPS-01 chart write throttle', () => {
  it('writes about every other 60Hz frame, never more than once per interval', async () => {
    const h = await mountPlaying();
    for (let i = 0; i < 30; i++) frame();
    const writes = mockPriceSeries.update.mock.calls.length;
    // 30 frames x 16ms = 480ms -> at most 480/30 + 1 writes; unthrottled it would be 30.
    expect(writes).toBeLessThanOrEqual(Math.floor((30 * 16) / CHART_WRITE_INTERVAL_MS) + 1);
    expect(writes).toBeGreaterThanOrEqual(12);
    h.unmount();
  });

  it('loses nothing: after the last frame the trailing write lands the exact final candle', async () => {
    const h = await mountPlaying();
    for (let i = 0; i < 7; i++) frame();
    act(() => usePlaybackStore.getState().setPaused(true));
    act(() => { vi.advanceTimersByTime(CHART_WRITE_INTERVAL_MS); });
    // 7 frames of 100ms after START: prints at +100..+700 -> 7 ticks, last price 100.06.
    expect(lastWrite()).toMatchObject({ time: START / 1000, open: 100, close: 100.06, high: 100.06, low: 100 });
    h.unmount();
  });

  it('writes an older bucket before a newer one, even inside one interval', async () => {
    const h = await mountPlaying();
    frame(); // 13:30 bucket, written (first write is immediate)
    frame(5 * 60_000); // jump into the 13:35 bucket within the same interval
    act(() => { vi.advanceTimersByTime(CHART_WRITE_INTERVAL_MS); });
    const times = mockPriceSeries.update.mock.calls.map((c) => c[0].time);
    // Non-decreasing: lightweight-charts rejects an update older than the last bar.
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    expect(times.at(-1)).toBe(START / 1000 + 300);
    h.unmount();
  });

  it('a rewind discards the pending candle instead of writing it later', async () => {
    const h = await mountPlaying();
    frame(); frame(); // second frame's candle is pending (inside the interval)
    const writesBefore = mockPriceSeries.update.mock.calls.length;
    act(() => {
      usePlaybackStore.getState().setPaused(true);
      usePlaybackStore.getState().seekTickTime(START);
    });
    act(() => { vi.advanceTimersByTime(5 * CHART_WRITE_INTERVAL_MS); });
    expect(mockPriceSeries.update.mock.calls.length).toBe(writesBefore);
    h.unmount();
  });
});
