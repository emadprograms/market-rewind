/** VWAP, EMA and ATR: right values, regular hours only, and never a price from after the playhead. */
import { describe, expect, it } from 'vitest';
import { atr, atrStopPrice, buildVwapTape, RunningEma, vwapBuckets, vwapPoints } from '../../src/lib/indicators';
import { IndicatorPlugin } from '../../src/lib/IndicatorPlugin';

const DAY = '2026-12-23'; // 09:30 ET = 14:30 UTC
const at = (t: string) => Date.parse(`${DAY}T${t}Z`);
const tick = (t: string, price: number, volume = 1) => ({ time: `${DAY} ${t}`, price, volume, symbol: 'NVDA' }) as any;

describe('VWAP', () => {
  const tape = buildVwapTape([
    tick('14:29:59.900', 500), // pre-market: not counted
    tick('14:30:00.250', 100),
    tick('14:31:00', 103, 2),
    tick('14:35:00', 110),
    tick('21:00:00', 900), // 16:00: the session is over
  ], DAY);
  const buckets = vwapBuckets(tape, '5min');

  it('starts at 09:30, weights by volume and stops at the close', () => {
    expect(Array.from(tape.value)).toEqual([100, 102, 104]);
    expect(buckets.map((b) => b.time * 1000)).toEqual([at('14:30:00'), at('14:35:00')]);
  });

  it('shows nothing from after the playhead', () => {
    expect(vwapPoints(tape, buckets, at('14:29:59'))).toEqual([]);
    expect(vwapPoints(tape, buckets, at('14:30:30')).map((p) => p.value)).toEqual([100]);
    expect(vwapPoints(tape, buckets, at('14:34:59')).map((p) => p.value)).toEqual([102]);
    expect(vwapPoints(tape, buckets, at('23:00:00')).map((p) => p.value)).toEqual([102, 104]);
  });

  it('ends at 13:00 on an early close, and is not drawn on 1D', () => {
    const half = buildVwapTape([
      { time: '2026-12-24 17:59:59', price: 10, volume: 1 }, { time: '2026-12-24 18:00:00', price: 99, volume: 1 },
    ] as any, '2026-12-24');
    expect(Array.from(half.value)).toEqual([10]);
    expect(vwapBuckets(tape, '1D')).toEqual([]);
  });
});

describe('EMA', () => {
  it('starts from the average of the first closes, then smooths; peek does not change it', () => {
    const ema = new RunningEma(3);
    [1, 2, 3].forEach((c) => ema.push(c));
    expect(ema.peek(6)).toBe(4);
    ema.push(4);
    expect(ema.values).toEqual([null, null, 2, 3]);
  });

  it('the chart plugin follows new, forming and replaced candles', () => {
    let bars: { time: number; close: number }[] = [];
    let copies = 0;
    const series: any = {
      data: () => { copies++; return bars; },
      dataByIndex: (i: number) => bars[i] ?? null,
      barsInLogicalRange: ({ to }: any) => (bars.length ? { barsBefore: 0, barsAfter: bars.length - 1 - to } : null),
    };
    const plugin = new IndicatorPlugin(() => null);
    plugin.attached({ chart: {}, series, requestUpdate: () => {} } as any);
    const fresh = () => {
      const ema = new RunningEma(9);
      bars.slice(0, -1).forEach((b) => ema.push(b.close));
      return { values: ema.values, live: ema.peek(bars[bars.length - 1].close) };
    };
    const shown = () => { const l = plugin.emaValues()!.lines[0]; return { values: l.values, live: l.live }; };

    bars = Array.from({ length: 30 }, (_, i) => ({ time: i, close: 100 + (i % 7) }));
    expect(shown()).toEqual(fresh());
    bars[29] = { time: 29, close: 150 }; // the forming candle moves
    expect(shown()).toEqual(fresh());
    bars = [...bars, { time: 30, close: 90 }, { time: 31, close: 91 }]; // two candles close
    expect(shown()).toEqual(fresh());
    expect(copies).toBe(1); // none of that copied the whole chart again
    bars = bars.slice(0, 20); // rewind
    expect(shown()).toEqual(fresh());
    bars = [{ time: -2, close: 5 }, { time: -1, close: 6 }, ...bars]; // older candles loaded
    expect(shown()).toEqual(fresh());
    bars = bars.map((b) => ({ ...b, close: b.close * 2 })); // another ticker, same times
    expect(shown()).toEqual(fresh());
  });
});

describe('ATR', () => {
  const run = (start: string, n: number, range: number) => Array.from({ length: n }, (_, i) => {
    const time = new Date(Date.parse(`${start}Z`) + i * 300000).toISOString().slice(0, 19).replace('T', ' ');
    return { time, open: 100, high: 100 + range, low: 100, close: 100, volume: 1 } as any;
  });
  const yesterday = run('2026-12-22T14:30:00', 78, 1);

  it('needs more than 14 closed candles and ignores the forming one', () => {
    const bars = run(`${DAY}T14:30:00`, 16, 2);
    bars[15].high = 500;
    expect(atr(bars, at('15:45:00'), 'NVDA')).toBe(2); // 15 closed, the 16th still forming
    expect(atr(bars, at('15:40:00'), 'NVDA')).toBeNull();
  });

  it('leaves out pre-market candles and the gap between days', () => {
    const gapped = run(`${DAY}T14:30:00`, 1, 1).map((b) => ({ ...b, high: 201, low: 200, close: 200 }));
    expect(atr([...yesterday, ...run(`${DAY}T13:00:00`, 18, 9), ...gapped], at('14:35:00'), 'NVDA')).toBe(1);
  });

  it('puts the stop that many ATRs plus the spread away, rounded away from the entry', () => {
    const o = { entry: 134.79, atr: 0.5, multiple: 1.5, spread: 0.32, tickSize: 0.01, decimals: 2 };
    expect(atrStopPrice({ ...o, side: 'BUY' })).toBe(133.72);
    expect(atrStopPrice({ ...o, side: 'SELL', atr: 0.501 })).toBe(135.87);
    expect(atrStopPrice({ ...o, side: 'BUY', atr: null })).toBeNull();
    expect(atrStopPrice({ ...o, side: 'BUY', entry: null })).toBeNull();
  });
});
