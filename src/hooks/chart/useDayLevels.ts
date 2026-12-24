import { useEffect, useMemo, useRef, useState } from 'react';
import type { ISeriesApi, IPriceLine } from 'lightweight-charts';
import { streamingClient } from '../../lib/streamingClient';
import { usePlaybackStore, isoToMs } from '../../store/usePlaybackStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { getUtcTimeFromEt } from '../../lib/timezones';
import type { MarketTick, RawBar } from '../../types';

/**
 * Yesterday's high, low and close (regular hours) and today's 09:30 open, drawn on every chart
 * of the replayed day. Today's open only appears once the playhead reaches 09:30, so it never
 * shows a price from the future. Yesterday's three lines can be switched off in the main settings.
 */
export interface DayLevels {
  yHigh: number;
  yLow: number;
  yClose: number;
}

const LINE_COLOR = '#9e9e9e';
const OPEN_COLOR = '#ab47bc';

/** Days to look back for the previous trading day: enough for any holiday stretch. */
const LOOKBACK_DAYS = 14;

/** `date` ("YYYY-MM-DD") moved back by `days` calendar days. */
function daysBefore(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** The last daily (regular-hours) bar dated before `date`. */
export function previousDailyBar(bars: RawBar[] | null | undefined, date: string): RawBar | null {
  if (!bars) return null;
  for (let i = bars.length - 1; i >= 0; i--) {
    const day = String(bars[i].time).slice(0, 10);
    if (day < date) return bars[i];
  }
  return null;
}

/** The first 1-minute bar at or after 09:30 ET on `date` (today's regular-hours open bar). */
export function openingBar(bars: RawBar[] | null | undefined, date: string): RawBar | null {
  if (!bars || !date) return null;
  const openMs = isoToMs(getUtcTimeFromEt(date, '09:30'));
  const dayEndMs = openMs + 7 * 3600 * 1000;
  for (const bar of bars) {
    const ms = isoToMs(bar.time);
    if (ms >= openMs && ms < dayEndMs) return bar;
  }
  return null;
}

/**
 * The first price at or after 09:30 ET on `date`, from the tape. Only the session's own stocks have
 * 1-minute bars in the store; one picked on a chart later has just its ticks.
 */
export function openingTickPrice(ticks: MarketTick[] | null | undefined, date: string): number | null {
  if (!ticks || !date) return null;
  const openMs = isoToMs(getUtcTimeFromEt(date, '09:30'));
  const first = ticks.find((t) => isoToMs(t.time) >= openMs);
  return first && isoToMs(first.time) < openMs + 7 * 3600 * 1000 ? first.price : null;
}

export function useDayLevels({
  priceSeriesRef,
  isHydrated,
  ticker,
  selectedDate,
}: {
  priceSeriesRef: React.MutableRefObject<ISeriesApi<'Candlestick'> | null>;
  isHydrated: boolean;
  ticker: string;
  selectedDate: string;
}) {
  const [levels, setLevels] = useState<DayLevels | null>(null);
  const sym = ticker.toUpperCase();

  // Yesterday's daily candle, once per stock and date. The start date matters: without it the
  // backend aggregates the stock's whole history (about 4s per chart on the real lake), and the
  // queue that builds up made the 1D chart's own request time out. 'desc' keeps the latest days.
  useEffect(() => {
    setLevels(null);
    if (!sym || !selectedDate) return;
    const ctrl = new AbortController();
    streamingClient
      .getCandles(sym, {
        timeframe: '1D',
        startTime: `${daysBefore(selectedDate, LOOKBACK_DAYS)} 00:00:00`,
        endTime: `${selectedDate} 00:00:00`,
        limit: 5,
        direction: 'desc',
        signal: ctrl.signal,
      })
      .then((bars) => {
        if (ctrl.signal.aborted) return;
        const prev = previousDailyBar(bars, selectedDate);
        setLevels(prev ? { yHigh: prev.high, yLow: prev.low, yClose: prev.close } : null);
      })
      .catch(() => { /* no levels when the service can't answer */ });
    return () => ctrl.abort();
  }, [sym, selectedDate]);

  // Today's open: only once the playhead has reached 09:30.
  const openMs = useMemo(() => (selectedDate ? isoToMs(getUtcTimeFromEt(selectedDate, '09:30')) : Infinity), [selectedDate]);
  const pastOpen = usePlaybackStore((s) => s.currentTime !== null && s.currentTime >= openMs);
  const symbolBars = usePlaybackStore((s) => s.barsBySymbol[sym]);
  const symbolTicks = usePlaybackStore((s) => s.ticksBySymbol?.[sym]);
  const todayOpen = useMemo(
    () => (pastOpen ? openingBar(symbolBars, selectedDate)?.open ?? openingTickPrice(symbolTicks, selectedDate) : null),
    [pastOpen, symbolBars, symbolTicks, selectedDate],
  );

  const showYesterdayLevels = useWorkspaceStore((s) => s.showYesterdayLevels);
  const linesRef = useRef<{ series: ISeriesApi<'Candlestick'>; lines: IPriceLine[] } | null>(null);

  useEffect(() => {
    const series = priceSeriesRef.current;
    const clear = () => {
      const held = linesRef.current;
      if (held) {
        for (const line of held.lines) {
          try { held.series.removePriceLine(line); } catch { /* series already gone */ }
        }
      }
      linesRef.current = null;
    };
    clear();
    if (!series || !isHydrated || typeof series.createPriceLine !== 'function') return clear;

    const make = (price: number, title: string, color: string) =>
      series.createPriceLine({
        price,
        color,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title,
        axisLabelColor: color,
        axisLabelTextColor: '#ffffff',
      });

    const lines: IPriceLine[] = [];
    if (levels && showYesterdayLevels) {
      lines.push(make(levels.yHigh, 'Y High', LINE_COLOR));
      lines.push(make(levels.yLow, 'Y Low', LINE_COLOR));
      lines.push(make(levels.yClose, 'Y Close', LINE_COLOR));
    }
    if (todayOpen !== null) lines.push(make(todayOpen, 'Open', OPEN_COLOR));
    linesRef.current = { series, lines };
    return clear;
  }, [priceSeriesRef, isHydrated, levels, showYesterdayLevels, todayOpen, ticker]);

  return { levels, todayOpen };
}
