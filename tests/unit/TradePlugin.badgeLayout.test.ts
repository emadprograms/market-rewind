import { describe, it, expect, vi, afterEach } from 'vitest';
import { TradePlugin, type ChartMarker } from '../../src/lib/TradePlugin';

/**
 * Regression tests for chart-execution-markers (.planning/debug/chart-execution-markers.md)
 *
 * The harness mimics the parts of lightweight-charts 4.2 the plugin uses:
 * - timeScale().timeToCoordinate(t) returns null unless t is EXACTLY a bar time (LWC 4.2 semantics)
 * - coordinateToLogical(x) inverts it to the bar index
 * - series.dataByIndex(i) returns the live bar (includes bars added by series.update())
 * - series.priceToCoordinate(p) = 1000 - p
 */
type Bar = { time: number; open: number; high: number; low: number; close: number };

function makeHarness(bars: Bar[]) {
  const times = () => bars.map(b => b.time);
  const timeScale = {
    timeToCoordinate: vi.fn((t: number) => {
      const i = times().indexOf(t);
      return i < 0 ? null : i * 10 + 5;
    }),
    coordinateToLogical: vi.fn((x: number) => Math.ceil((x - 5) / 10)),
    getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 10 })),
    width: vi.fn(() => 100),
  };
  const chart = { timeScale: () => timeScale };
  const series = {
    priceToCoordinate: vi.fn((p: number) => 1000 - p),
    priceFormatter: () => ({ format: (p: number) => String(p) }),
    dataByIndex: vi.fn((i: number) => bars[i] ?? null),
    data: vi.fn(() => bars),
  };
  const requestUpdate = vi.fn();
  const plugin = new TradePlugin();
  plugin.attached({ chart, series, requestUpdate } as any);
  return { plugin, chart, series, timeScale, requestUpdate };
}

function makeTarget() {
  const canvasRect = vi.fn(() => ({ left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300 }));
  const ctx: any = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    stroke: vi.fn(), fill: vi.fn(), closePath: vi.fn(), arc: vi.fn(), setLineDash: vi.fn(),
    canvas: { getBoundingClientRect: canvasRect },
  };
  const target = {
    useMediaCoordinateSpace: (cb: (scope: any) => void) => cb({ context: ctx, mediaSize: { width: 500, height: 300 } }),
  };
  return { ctx, target, canvasRect };
}

function paint(plugin: TradePlugin, target: ReturnType<typeof makeTarget>['target']) {
  // LWC calls updateAllViews() then asks each pane view for a renderer and draws it
  plugin.updateAllViews();
  plugin.paneViews().forEach(v => v.renderer()?.draw(target as any, false));
}

const bars: Bar[] = [
  { time: 1000, open: 100, high: 110, low: 90, close: 105 },
  { time: 2000, open: 105, high: 120, low: 95, close: 115 },
];

const exec = (over: Partial<ChartMarker>): ChartMarker => ({
  id: 'e1', epic: 'AAPL', price: 100, direction: 'BUY', size: 1, type: 'EXECUTION', ...over,
});

afterEach(() => vi.restoreAllMocks());

describe('TradePlugin - EXECUTION items without a bar (issue 1)', () => {
  it('does not draw a horizontal line for an execution whose time has no bar', () => {
    const { plugin } = makeHarness(bars);
    const { ctx, target } = makeTarget();
    plugin.setItems([exec({ time: 1500 as any })]); // 1500 is not a bar time -> x === null

    paint(plugin, target);

    expect(ctx.lineTo).not.toHaveBeenCalled();
    expect(ctx.moveTo).not.toHaveBeenCalled();
  });

  it('excludes executions without an x coordinate from the view data', () => {
    const { plugin } = makeHarness(bars);
    plugin.setItems([exec({ time: 1500 as any }), exec({ id: 'e2', time: undefined })]);
    expect(plugin._getViewData()).toEqual([]);
  });

  it('still draws executions that sit on a bar', () => {
    const { plugin } = makeHarness(bars);
    const { ctx, target } = makeTarget();
    plugin.setItems([exec({ time: 2000 as any })]);
    paint(plugin, target);
    expect(ctx.fill).toHaveBeenCalledTimes(1);
  });
});

describe('TradePlugin - arrow anchored to the live bar (issue 2)', () => {
  it('uses the current low of the matched series bar, not a stale snapshot', () => {
    const liveBars = bars.map(b => ({ ...b }));
    const { plugin } = makeHarness(liveBars);
    const { ctx, target } = makeTarget();
    // Snapshot says low=95 but the live candle has since extended down to 80
    plugin.setItems([exec({ time: 2000 as any, candleLow: 95, candleHigh: 120 })]);
    liveBars[1].low = 80;

    paint(plugin, target);

    // x = 1*10+5 = 15 ; y(low=80) = 920 ; BUY arrow tip = y + 6
    expect(ctx.moveTo).toHaveBeenCalledWith(15, 926);
  });
});

describe('TradePlugin - repaint loop and per-frame work (perf)', () => {
  it('updateAllViews only invalidates and never requests another update', () => {
    const { plugin, requestUpdate } = makeHarness(bars);
    plugin.setItems([exec({ time: 2000 as any })]);
    requestUpdate.mockClear();

    plugin.updateAllViews();
    plugin.updateAllViews();

    expect(requestUpdate).not.toHaveBeenCalled();
  });

  it('setters still request an update', () => {
    const { plugin, requestUpdate } = makeHarness(bars);
    plugin.setItems([exec({ time: 2000 as any })]);
    expect(requestUpdate).toHaveBeenCalled();
  });

  it('does not console.log while painting', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { plugin } = makeHarness(bars);
    const { target } = makeTarget();
    plugin.setItems([exec({ time: 2000 as any }), exec({ id: 'e2', time: 1500 as any })]);
    paint(plugin, target);
    paint(plugin, target);
    expect(log).not.toHaveBeenCalled();
  });

  it('does not rewrite badge styles or re-measure badges on every frame', () => {
    const { plugin } = makeHarness(bars);
    const { target, canvasRect } = makeTarget();

    let topWrites = 0;
    let top = '';
    const style: any = { display: 'none' };
    Object.defineProperty(style, 'top', {
      get: () => top,
      set: (v: string) => { topWrites++; top = v; },
    });
    const badgeRect = vi.fn(() => ({ left: 300, right: 400, top: 0, bottom: 18, width: 100, height: 18 }));
    const el: any = { style, getBoundingClientRect: badgeRect, parentElement: null };

    plugin.setItems([{ id: 'p1', epic: 'AAPL', price: 100, direction: 'BUY', size: 1, type: 'POSITION' }]);
    plugin.registerBadgeRef('p1', { current: el });

    paint(plugin, target);
    paint(plugin, target);
    paint(plugin, target);

    expect(topWrites).toBe(1);
    expect(badgeRect.mock.calls.length).toBeLessThanOrEqual(1);
    expect(canvasRect.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('TradePlugin - badge ref pruning', () => {
  it('drops badge refs for ids that are no longer in the item list', () => {
    const { plugin } = makeHarness(bars);
    const pos = (id: string): ChartMarker => ({ id, epic: 'AAPL', price: 100, direction: 'BUY', size: 1, type: 'POSITION' });
    plugin.setItems([pos('a'), pos('b')]);
    plugin.registerBadgeRef('a', { current: null });
    plugin.registerBadgeRef('b', { current: null });

    plugin.setItems([pos('a')]);

    expect([...plugin._badgeRefs.keys()]).toEqual(['a']);
  });
});
