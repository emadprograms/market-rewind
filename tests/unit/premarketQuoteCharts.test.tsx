/**
 * PREMARKET-QUOTE-01 (docs/HANDOVER-premarket-price-mismatch.md): a 5m and an RTH-only 1D chart on
 * the same symbol must draw the same Bid/Ask at load, before the symbol's first tick. The 1D
 * chart's last candle is yesterday's close and the 5m chart's is the premarket price, so a chart
 * that used its own candle for the lines showed two different prices until the next step.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChartLifecycle } from '../../src/hooks/useChartLifecycle';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import type { RawBar, MarketTick } from '../../src/types';
import { mockChart } from '../helpers/chart-simulation';

vi.mock('../../src/hooks/chart/useChartInit', () => ({ useChartInit: vi.fn() }));
vi.mock('../../src/hooks/chart/useChartPlugins', () => ({
  useChartPlugins: vi.fn(() => ({
    shadingPluginRef: { current: null },
    vpPluginRef: { current: null },
    rayPluginRef: { current: null },
    rectPluginRef: { current: null },
    tradePluginRef: { current: null },
    updateShadingConfig: vi.fn(),
    pluginVersion: 0,
  })),
}));

const ms = (iso: string) => new Date(iso).getTime();

const nvdaMinuteBars: RawBar[] = [
  { time: '2026-12-17 14:09:00', open: 129.7, high: 129.9, low: 129.6, close: 129.83, volume: 100, session: 'PRE' },
  { time: '2026-12-17 14:10:00', open: 129.83, high: 130.3, low: 129.8, close: 130.2, volume: 100, session: 'PRE' },
];
// What each chart shows at 09:10: the 5m chart's last candle is premarket, the RTH-only 1D chart's
// is yesterday's daily candle.
const fiveMinBars: RawBar[] = [
  { time: '2026-12-17 14:05:00', open: 129.5, high: 129.9, low: 129.4, close: 129.83, volume: 500, session: 'PRE' },
];
const dailyBars: RawBar[] = [
  { time: '2026-12-16 12:00:00', open: 121.0, high: 123.5, low: 120.5, close: 122.92, volume: 9000, session: 'REG' },
];

function makeSeries() {
  const lines: Record<string, any> = {};
  const series = {
    setData: vi.fn(),
    update: vi.fn(),
    applyOptions: vi.fn(),
    createPriceLine: vi.fn((opts: any) => {
      const line = { price: opts.price, applyOptions: vi.fn((o: any) => { line.price = o.price ?? line.price; }) };
      lines[opts.title] = line;
      return line;
    }),
    removePriceLine: vi.fn((line: any) => {
      for (const k of Object.keys(lines)) if (lines[k] === line) delete lines[k];
    }),
  };
  return { series, lines };
}

function makeChart() {
  const timeScale = {
    scrollToPosition: vi.fn(),
    scrollToRealTime: vi.fn(),
    getVisibleLogicalRange: vi.fn().mockReturnValue({ from: 10, to: 20 }),
    setVisibleLogicalRange: vi.fn(),
    options: vi.fn().mockReturnValue({ rightOffset: 15 }),
  };
  return { ...mockChart, timeScale: vi.fn().mockReturnValue(timeScale), priceScale: vi.fn().mockReturnValue({ applyOptions: vi.fn() }) };
}

describe('PREMARKET-QUOTE-01: 5m and 1D charts on one symbol agree on Bid/Ask at load', () => {
  let five: ReturnType<typeof makeSeries>;
  let daily: ReturnType<typeof makeSeries>;

  beforeEach(async () => {
    vi.clearAllMocks();
    five = makeSeries();
    daily = makeSeries();
    const fiveChart = makeChart();
    const dailyChart = makeChart();
    const { useChartInit } = await import('../../src/hooks/chart/useChartInit');
    vi.mocked(useChartInit).mockImplementation(({ timeframe }: any) => ({
      chartRef: { current: (timeframe === '1D' ? dailyChart : fiveChart) as any },
      priceSeriesRef: { current: (timeframe === '1D' ? daily.series : five.series) as any },
      volumeSeriesRef: {
        current: { setData: vi.fn(), update: vi.fn(), applyOptions: vi.fn(), priceScale: () => ({ applyOptions: vi.fn() }) } as any,
      },
      lastBarSpacingRef: { current: null },
    }) as any);

    // Session ticker AAPL; NVDA's first tick prints at 09:10:03, after the 09:10:00 playhead.
    const s = usePlaybackStore.getState();
    s.reset();
    s.setMasterData([]);
    s.setBarsBySymbol({ NVDA: nvdaMinuteBars });
    s.setBufferedTicks([
      { time: '2026-12-17T14:09:30Z', price: 327.16, volume: 1, symbol: 'AAPL', session: 'PRE' } as MarketTick,
      { time: '2026-12-17T14:10:03Z', price: 129.9, bid: 129.89, ask: 129.91, volume: 1, symbol: 'NVDA', session: 'PRE' } as MarketTick,
    ]);
    s.setPaused(true);
    s.seekTickTime(ms('2026-12-17T14:10:00Z'));
  });

  const render = (timeframe: '5min' | '1D', bars: RawBar[]) =>
    renderHook(() =>
      useChartLifecycle({
        chartContainerRef: { current: document.createElement('div') },
        ticker: 'NVDA',
        timeframe: timeframe as any,
        showEth: timeframe !== '1D',
        showVP: false,
        chartData: bars,
        localMasterData: bars,
        isLoadingHistory: false,
        pendingHistoryPrependRef: { current: null },
        drawings: {},
        isDrawingMode: false,
        chartRef: { current: null },
        priceSeriesRef: { current: null },
      } as any)
    );

  it('draws equal Bid and Ask on both charts, from the store quote, not each chart\'s candle', async () => {
    render('5min', fiveMinBars);
    render('1D', dailyBars);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });

    expect(five.lines.Bid?.price).toBeDefined();
    expect(daily.lines.Bid?.price).toBe(five.lines.Bid.price);
    expect(daily.lines.Ask?.price).toBe(five.lines.Ask.price);
    // Not yesterday's close (122.92 -/+ 0.01).
    expect(daily.lines.Bid.price).not.toBeCloseTo(122.91, 2);
  });

  it('still agree after stepping forward', async () => {
    render('5min', fiveMinBars);
    render('1D', dailyBars);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    act(() => { usePlaybackStore.getState().seekTickTime(ms('2026-12-17T14:12:00Z')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });

    expect(daily.lines.Bid?.price).toBe(129.89);
    expect(five.lines.Bid?.price).toBe(129.89);
    expect(daily.lines.Ask?.price).toBe(five.lines.Ask?.price);
  });
});
