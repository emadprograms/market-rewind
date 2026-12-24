import type { InstrumentRules, Side } from './types';

/**
 * Risk-based sizing for the order ticket: from your dollar risk and your stop, the share count;
 * and for any size, the dollars at risk and the RR to your target.
 */
export interface RiskView {
  /** Entry price the numbers are worked from (limit/stop level, or ask for a buy / bid for a sell). */
  entry: number | null;
  /** Distance from entry to stop, per share, or null when the stop is missing or on the wrong side. */
  riskPerShare: number | null;
  /** Shares for your dollar risk, rounded down to the size step; null when it can't be worked out. */
  sharesForRisk: number | null;
  /** Dollars lost at the stop with the size on the ticket. */
  riskAtSize: number | null;
  /** Target distance over stop distance, or null without both. */
  rr: number | null;
  /** Plain words when the stop or target is on the wrong side of the entry. */
  problem: string | null;
}

export function riskView(options: {
  side: Side;
  entry: number | null;
  stop: number | null;
  target: number | null;
  riskDollars: number | null;
  size: number;
  rules: Pick<InstrumentRules, 'sizeIncrement' | 'minSize'>;
}): RiskView {
  const { side, entry, stop, target, riskDollars, size, rules } = options;
  const empty: RiskView = { entry, riskPerShare: null, sharesForRisk: null, riskAtSize: null, rr: null, problem: null };
  if (entry === null || !Number.isFinite(entry) || stop === null || !Number.isFinite(stop)) return empty;

  const isBuy = side === 'BUY';
  const riskPerShare = isBuy ? entry - stop : stop - entry;
  if (!(riskPerShare > 0)) {
    return { ...empty, problem: isBuy ? 'For a buy, the stop loss must be below the entry.' : 'For a sell, the stop loss must be above the entry.' };
  }

  let rr: number | null = null;
  let problem: string | null = null;
  if (target !== null && Number.isFinite(target)) {
    const reward = isBuy ? target - entry : entry - target;
    if (reward > 0) rr = Math.round((reward / riskPerShare) * 100) / 100;
    else problem = isBuy ? 'For a buy, the take profit must be above the entry.' : 'For a sell, the take profit must be below the entry.';
  }

  let sharesForRisk: number | null = null;
  if (riskDollars !== null && riskDollars > 0) {
    const raw = riskDollars / riskPerShare;
    const steps = Math.floor(raw / rules.sizeIncrement + 1e-9);
    const shares = Math.round(steps * rules.sizeIncrement * 1e6) / 1e6;
    sharesForRisk = shares >= rules.minSize ? shares : null;
  }

  const riskAtSize = Number.isFinite(size) && size > 0 ? Math.round(riskPerShare * size * 100) / 100 : null;
  return { entry, riskPerShare: Math.round(riskPerShare * 1e6) / 1e6, sharesForRisk, riskAtSize, rr, problem };
}
