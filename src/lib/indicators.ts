import type { MarketTick, RawBar, Timeframe } from '../types';
import { isoToMs } from '../store/usePlaybackStore';
import { getBucketTime } from './dailyIndex';
import { getSessionType, getUtcTimeFromEt, rthCloseMinutesEt } from './timezones';

/**
 * VWAP, EMA and ATR, with the trading terminal's rules. Every function takes the playhead and
 * never uses a price from after it.
 */

export const ATR_PERIOD = 14;
export const ATR_TIMEFRAME_MIN = 5;

/**
 * Running VWAP after every regular-hours tick of one day.
 *
 * The lake has no share volume: a tick's volume is 1 per price update, so this weights by how often
 * the price updated and will differ from an exchange VWAP.
 */
export interface VwapTape {
  ms: Float64Array;
  value: Float64Array;
}

export function buildVwapTape(ticks: readonly MarketTick[] | undefined, date: string): VwapTape {
  const openMs = date ? isoToMs(getUtcTimeFromEt(date, '09:30')) : NaN;
  const closeMs = openMs + (rthCloseMinutesEt(date) - 570) * 60000;
  const ms: number[] = [];
  const value: number[] = [];
  let money = 0;
  let volume = 0;
  for (const tick of ticks ?? []) {
    const t = isoToMs(tick.time);
    if (!(t >= openMs) || !(tick.price > 0)) continue;
    if (t >= closeMs) break;
    const weight = tick.volume > 0 ? tick.volume : 1;
    money += tick.price * weight;
    volume += weight;
    ms.push(t);
    value.push(money / volume);
  }
  return { ms: Float64Array.from(ms), value: Float64Array.from(value) };
}

/** Index of the last entry at or before `ms`, or -1. */
export function lastAtOrBefore(sorted: ArrayLike<number>, ms: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** One candle's place in a VwapTape: the candle's chart time and its last tick. */
export interface VwapBucket {
  time: number;
  first: number;
  last: number;
}

export function vwapBuckets(tape: VwapTape, timeframe: Timeframe): VwapBucket[] {
  if (timeframe === '1D') return [];
  const out: VwapBucket[] = [];
  for (let i = 0; i < tape.ms.length; i++) {
    const time = getBucketTime(tape.ms[i], timeframe);
    const open = out[out.length - 1];
    if (open?.time === time) open.last = i;
    else out.push({ time, first: i, last: i });
  }
  return out;
}

export interface LinePoint {
  time: number;
  value: number;
}

/** The VWAP line up to the playhead: one point per candle, the last one still moving. */
export function vwapPoints(tape: VwapTape, buckets: readonly VwapBucket[], nowMs: number): LinePoint[] {
  const now = lastAtOrBefore(tape.ms, nowMs);
  const out: LinePoint[] = [];
  for (const b of buckets) {
    if (b.first > now) break;
    out.push({ time: b.time, value: tape.value[Math.min(b.last, now)] });
  }
  return out;
}

/** The next EMA value. The first `period` closes are averaged to start it. */
export function nextEma(previous: number, close: number, period: number): number {
  return previous + (2 / (period + 1)) * (close - previous);
}

/**
 * EMA of a growing list of closed candles. `closes` is only ever appended to, so a new candle costs
 * one step instead of a pass over the whole chart.
 */
export class RunningEma {
  readonly values: (number | null)[] = [];
  private seed = 0;
  constructor(readonly period: number) {}
  push(close: number): void {
    const n = this.values.length + 1;
    if (n < this.period) { this.seed += close; this.values.push(null); return; }
    if (n === this.period) { this.values.push((this.seed + close) / this.period); return; }
    this.values.push(nextEma(this.values[n - 2]!, close, this.period));
  }
  /** What the value would be if the forming candle closed at `close`. */
  peek(close: number): number | null {
    const n = this.values.length + 1;
    if (n < this.period) return null;
    if (n === this.period) return (this.seed + close) / this.period;
    return nextEma(this.values[n - 2]!, close, this.period);
  }
}

/**
 * Average true range over the last 14 closed candles (Wilder's smoothing over the older ones), or
 * null with too few. Only regular hours count and the gap between two days is left out, so a gap up
 * at the open does not swell it all morning. Without enough regular candles every candle counts.
 */
export function atr(bars: readonly RawBar[], nowMs: number, ticker: string, minutes = ATR_TIMEFRAME_MIN, period = ATR_PERIOD): number | null {
  const withMs = bars.map((bar) => ({ bar, ms: isoToMs(bar.time) })).filter((b) => b.ms + minutes * 60000 <= nowMs);
  const regular = withMs.filter((b) => getSessionType(b.ms / 1000, ticker) === 'RTH');
  const used = regular.length > period ? regular : withMs;
  if (used.length <= period) return null;

  const ranges: number[] = [];
  for (let i = 1; i < used.length; i++) {
    const { high, low } = used[i].bar;
    const previousClose = used[i - 1].bar.close;
    const sameDay = used[i].bar.time.slice(0, 10) === used[i - 1].bar.time.slice(0, 10);
    ranges.push(sameDay ? Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)) : high - low);
  }
  let value = ranges.slice(0, period).reduce((sum, r) => sum + r, 0) / period;
  for (const range of ranges.slice(period)) value = (value * (period - 1) + range) / period;
  return value > 0 ? value : null;
}

/**
 * The stop price `multiple` ATRs from the entry. The spread is added, as in the terminal: a buy
 * enters at the ask but its stop is hit on the bid, so without it the stop starts out tighter than
 * asked. Rounded away from the entry to the price step.
 */
export function atrStopPrice(o: {
  side: 'BUY' | 'SELL'; entry: number | null; atr: number | null; multiple: number; spread: number | null; tickSize: number; decimals: number;
}): number | null {
  if (o.entry === null || !Number.isFinite(o.entry) || o.atr === null || !(o.multiple > 0)) return null;
  const distance = o.atr * o.multiple + Math.max(0, o.spread ?? 0);
  const steps = o.side === 'BUY' ? Math.floor((o.entry - distance) / o.tickSize + 1e-6) : Math.ceil((o.entry + distance) / o.tickSize - 1e-6);
  const price = Number((steps * o.tickSize).toFixed(o.decimals));
  return price > 0 ? price : null;
}
