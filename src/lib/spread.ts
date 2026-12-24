import type { MarketTick } from '../types';

/**
 * The quoted spread (ask minus bid) of a tick, or null when the tick has no real quote.
 *
 * A tick built from 1-minute bars carries no quote of its own: the chart draws its Bid/Ask lines a
 * cent either side of the price, and `synthesizeTicksFromBars` writes the same cent into the tick.
 * A spread read from those would always say 0.02, so it is not shown at all.
 */
export function quotedSpread(tick: MarketTick | null | undefined): number | null {
  if (!tick || tick.isSynthesized || tick.source === 'SYNTHETIC') return null;
  const { bid, ask } = tick;
  if (typeof bid !== 'number' || typeof ask !== 'number' || !(bid > 0) || !(ask >= bid)) return null;
  return Number((ask - bid).toFixed(4));
}

/** Cents, with up to two more decimals when the quote has them: 0.04, 0.005. */
export function formatSpread(spread: number | null): string {
  if (spread === null) return '–';
  return spread.toFixed(4).replace(/0{1,2}$/, '');
}
