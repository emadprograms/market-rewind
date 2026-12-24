import { useEffect, useRef, useState } from 'react';
import { usePlaybackStore, isoToMs } from '../../store/usePlaybackStore';
import { getSessionType } from '../../lib/timezones';
import { TF_SECONDS } from '../../types';
import type { MarketTick, RawBar, RayDrawing, Timeframe } from '../../types';

/**
 * Pause at a level: while the replay plays, when one of this chart's candles closes past one of
 * your rays (its close is on the other side of the level from the candle before), the replay
 * pauses and the chart says which level it was. Uses the chart's own timeframe, like the
 * terminal's candle-close alerts. 1D charts don't pause (their candle closes at the end of day).
 */
export interface LevelCloseHit {
  price: number;
  label?: string;
  direction: 'above' | 'below';
  close: number;
  /** Start of the candle that closed past the level (ms). */
  candleStartMs: number;
}

/** The price at the close of the candle that ends at `endMs` (exclusive): last tick, else last 1m bar. */
export function closeBefore(endMs: number, ticks: MarketTick[] | undefined, bars: RawBar[] | undefined, startMs: number): number | null {
  if (ticks && ticks.length > 0) {
    let lo = 0;
    let hi = ticks.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (isoToMs(ticks[mid].time) < endMs) { idx = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    if (idx >= 0 && isoToMs(ticks[idx].time) >= startMs && ticks[idx].price > 0) return ticks[idx].price;
  }
  if (bars && bars.length > 0) {
    for (let i = bars.length - 1; i >= 0; i--) {
      const ms = isoToMs(bars[i].time);
      if (ms + 60000 <= endMs) return ms >= startMs ? bars[i].close : null;
    }
  }
  return null;
}

/** The first ray that the move from `prevClose` to `close` closed past, or null. */
export function levelCrossed(rays: RayDrawing[], prevClose: number, close: number): { ray: RayDrawing; direction: 'above' | 'below' } | null {
  for (const ray of rays) {
    if (prevClose < ray.price && close > ray.price) return { ray, direction: 'above' };
    if (prevClose > ray.price && close < ray.price) return { ray, direction: 'below' };
  }
  return null;
}

export function useLevelCloseAlert({
  ticker,
  timeframe,
  showEth,
  rays,
  enabled,
}: {
  ticker: string;
  timeframe: Timeframe;
  showEth: boolean;
  rays: RayDrawing[];
  enabled: boolean;
}) {
  const [hit, setHit] = useState<LevelCloseHit | null>(null);
  const raysRef = useRef(rays);
  raysRef.current = rays;

  useEffect(() => {
    setHit(null);
    if (!enabled || timeframe === '1D') return;
    const sym = ticker.toUpperCase();
    const durMs = (TF_SECONDS[timeframe] || 60) * 1000;
    const bucketOf = (ms: number) => Math.floor(ms / durMs) * durMs;

    let lastBucket: number | null = null;
    let lastClose: number | null = null;
    let seenEpoch = usePlaybackStore.getState().seekEpoch;

    return usePlaybackStore.subscribe((state) => {
      if (state.isPaused || state.currentTime === null) {
        // A pause or seek starts the comparison again from the next closed candle.
        lastBucket = null;
        lastClose = null;
        return;
      }
      if (state.seekEpoch !== seenEpoch) {
        seenEpoch = state.seekEpoch;
        lastBucket = null;
        lastClose = null;
      }
      const bucket = bucketOf(state.currentTime);
      if (lastBucket === null) {
        lastBucket = bucket;
        return;
      }
      if (bucket <= lastBucket) return;

      // The candle that started at bucket - durMs has just closed.
      const closedStart = bucket - durMs;
      const visible = showEth || getSessionType(closedStart / 1000, sym) === 'RTH';
      const close = visible
        ? closeBefore(bucket, state.ticksBySymbol?.[sym], state.barsBySymbol?.[sym], closedStart)
        : null;
      lastBucket = bucket;
      if (close === null) return;

      const prev = lastClose;
      lastClose = close;
      if (prev === null) return;

      const crossed = levelCrossed(raysRef.current || [], prev, close);
      if (crossed) {
        usePlaybackStore.getState().setPaused(true);
        setHit({ price: crossed.ray.price, label: crossed.ray.label, direction: crossed.direction, close, candleStartMs: closedStart });
      }
    });
  }, [ticker, timeframe, showEth, enabled]);

  // Playing again clears the message.
  useEffect(() => {
    if (!hit) return;
    return usePlaybackStore.subscribe((s) => { if (!s.isPaused) setHit(null); });
  }, [hit]);

  return { hit, dismiss: () => setHit(null) };
}
