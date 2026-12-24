import type { AccountState } from './orderSimulator/types';
import { formatDate } from './dateFormat';

/**
 * One finished practice trade, as kept in the journal: what you traded, where you got in and
 * out, the result and (when the trade had a stop) its RR against the first stop you set.
 */
export interface JournalRow {
  /** Stable across re-reads of the same trade: date, symbol, entry time and position. */
  key: string;
  date: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  size: number;
  entryMs: number;
  entryPrice: number;
  exitMs: number;
  exitPrice: number;
  /** The first stop loss set on the trade, or null when it had none. */
  stopPrice: number | null;
  pnl: number;
  /** Result in units of the planned risk (entry to first stop), or null without a stop. */
  rr: number | null;
}

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

/** The journal rows for every closed position in the simulated account. */
export function journalRows(state: AccountState, date: string): JournalRow[] {
  const rows: JournalRow[] = [];
  for (const position of state.positions) {
    if (position.state !== 'CLOSED') continue;
    const exits = state.fills.filter((f) => f.positionId === position.positionId && f.fillId !== position.entryFillId);
    if (exits.length === 0) continue;
    const exitQty = exits.reduce((s, f) => s + f.quantity, 0);
    const exitPrice = exitQty > 0 ? exits.reduce((s, f) => s + f.price * f.quantity, 0) / exitQty : exits[exits.length - 1].price;
    const exitMs = Math.max(...exits.map((f) => f.replayMs));

    const stops = state.orders
      .filter((o) => o.positionId === position.positionId && o.purpose === 'STOP_LOSS' && o.level !== null)
      .sort((a, b) => a.submittedAt - b.submittedAt);
    const stopPrice = stops.length > 0 ? stops[0].level : null;

    const sign = position.direction === 'LONG' ? 1 : -1;
    const perShare = (exitPrice - position.entryPrice) * sign;
    const risk = stopPrice !== null ? Math.abs(position.entryPrice - stopPrice) : 0;

    rows.push({
      key: `${date}|${position.symbol}|${position.entryReplayMs}|${position.positionId}`,
      date,
      symbol: position.symbol,
      direction: position.direction,
      size: position.size,
      entryMs: position.entryReplayMs,
      entryPrice: position.entryPrice,
      exitMs,
      exitPrice: round(exitPrice, 4),
      stopPrice,
      pnl: round(position.realizedPnl, 2),
      rr: risk > 0 ? round(perShare / risk, 2) : null,
    });
  }
  return rows.sort((a, b) => a.entryMs - b.entryMs);
}

const etTime = (ms: number) =>
  formatDate(ms, 'en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function journalTime(ms: number): string {
  return etTime(ms);
}

/** CSV of the rows, for your log. Times are New York time. */
export function journalCsv(rows: JournalRow[]): string {
  const header = ['Date', 'Symbol', 'Direction', 'Size', 'Entry time (ET)', 'Entry', 'Stop', 'Exit time (ET)', 'Exit', 'PnL', 'RR'];
  const lines = rows.map((r) => [
    r.date,
    r.symbol,
    r.direction,
    String(r.size),
    etTime(r.entryMs),
    String(r.entryPrice),
    r.stopPrice === null ? '' : String(r.stopPrice),
    etTime(r.exitMs),
    String(r.exitPrice),
    r.pnl.toFixed(2),
    r.rr === null ? '' : r.rr.toFixed(2),
  ].join(','));
  return [header.join(','), ...lines].join('\n') + '\n';
}
