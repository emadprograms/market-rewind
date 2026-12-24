import { useEffect, useMemo, useState } from 'react';
import { streamingClient } from '../lib/streamingClient';
import { atr, ATR_TIMEFRAME_MIN } from '../lib/indicators';
import type { RawBar } from '../types';

/** Enough calendar days for 14 regular 5m candles after any holiday stretch. */
const LOOKBACK_DAYS = 10;

/** The 5m ATR (14) of `symbol` at the playhead, or null while loading or without data. */
export function useStopAtr(symbol: string, date: string, nowMs: number): number | null {
  const [loaded, setLoaded] = useState<{ key: string; bars: RawBar[] } | null>(null);
  const key = `${symbol}|${date}`;

  useEffect(() => {
    if (!symbol || !date) return;
    const from = new Date(`${date}T12:00:00Z`);
    from.setUTCDate(from.getUTCDate() - LOOKBACK_DAYS);
    const ctrl = new AbortController();
    streamingClient
      .getCandles(symbol, {
        timeframe: '5min',
        startTime: `${from.toISOString().slice(0, 10)} 00:00:00`,
        endTime: `${date} 23:59:59`,
        limit: 1000,
        direction: 'desc',
        signal: ctrl.signal,
      })
      .then((bars) => { if (!ctrl.signal.aborted) setLoaded({ key, bars: bars || [] }); })
      .catch(() => { /* no ATR: the ticket says so */ });
    return () => ctrl.abort();
  }, [symbol, date, key]);

  // Only closed candles count, so the value changes once per candle, not on every quote.
  const candle = Math.floor(nowMs / (ATR_TIMEFRAME_MIN * 60000));
  return useMemo(
    () => (loaded?.key === key ? atr(loaded.bars, candle * ATR_TIMEFRAME_MIN * 60000, symbol) : null),
    [loaded, key, candle, symbol],
  );
}
