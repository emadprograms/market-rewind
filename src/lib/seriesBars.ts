import type { ISeriesApi, SeriesType, Time } from 'lightweight-charts';

/**
 * Cheap reads of a series' bars.
 *
 * `series.data()` copies every bar into new objects on each call (thousands of them on an
 * intraday chart). Called from a paint, a timer or a scroll handler, that copy runs many times
 * a second on every chart and keeps the CPU busy. These helpers read only what is needed:
 * a binary search inside the chart library, and one object per bar asked for.
 */

type BarSeries = Pick<ISeriesApi<SeriesType>, 'data'> &
  Partial<Pick<ISeriesApi<SeriesType>, 'barsInLogicalRange' | 'dataByIndex'>>;

/** A logical index far beyond any series, used to find the last bar. */
const FAR = 1e9;

/**
 * Logical indexes of the first and last bar of `series`, or null when it holds no bars.
 * With one series per chart (plus the volume histogram on the same times) these are
 * 0 and bar count - 1, the indexes `series.data()` would give.
 */
export function seriesIndexRange(series: BarSeries | null | undefined): { first: number; last: number } | null {
  if (!series) return null;
  if (typeof series.barsInLogicalRange === 'function') {
    const info = series.barsInLogicalRange({ from: 0, to: FAR } as any);
    if (!info) return null;
    return { first: 0 - info.barsBefore, last: FAR + info.barsAfter };
  }
  if (typeof series.data !== 'function') return null;
  const length = series.data().length;
  return length > 0 ? { first: 0, last: length - 1 } : null;
}

/** Logical index of the last bar of `series`, or null when it holds no bars. */
export function lastBarIndex(series: BarSeries | null | undefined): number | null {
  return seriesIndexRange(series)?.last ?? null;
}

/**
 * Reads bars by logical index. `bar(i)` is what `series.data()[i]` was (null past either end).
 * Falls back to one `data()` copy when the series has no `dataByIndex` (test doubles).
 */
export function barReader<T extends { time: Time }>(series: BarSeries): { bar: (index: number) => T | null; range: { first: number; last: number } | null } {
  if (typeof series.dataByIndex === 'function' && typeof series.barsInLogicalRange === 'function') {
    return {
      bar: (index) => (series.dataByIndex!(index) as T | null) ?? null,
      range: seriesIndexRange(series),
    };
  }
  const data = (typeof series.data === 'function' ? series.data() : []) as readonly T[];
  return {
    bar: (index) => data[index] ?? null,
    range: data.length > 0 ? { first: 0, last: data.length - 1 } : null,
  };
}
