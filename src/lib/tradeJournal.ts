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
  /** Your own words about the trade. */
  note?: string;
}

export interface JournalStats {
  trades: number;
  wins: number;
  losses: number;
  /** Wins out of all trades, 0 to 1; null without trades. */
  winRate: number | null;
  total: number;
  averageWin: number | null;
  averageLoss: number | null;
  /** Average RR over the trades that had a stop, and how many those are. */
  averageRr: number | null;
  tradesWithRr: number;
}

const mean = (values: number[]): number | null => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);

export function journalStats(rows: readonly JournalRow[]): JournalStats {
  const wins = rows.filter((r) => r.pnl > 0).map((r) => r.pnl);
  const losses = rows.filter((r) => r.pnl < 0).map((r) => r.pnl);
  const rrs = rows.map((r) => r.rr).filter((rr): rr is number => rr !== null);
  return {
    trades: rows.length,
    wins: wins.length,
    losses: losses.length,
    winRate: rows.length ? wins.length / rows.length : null,
    total: rows.reduce((s, r) => s + r.pnl, 0),
    averageWin: mean(wins),
    averageLoss: mean(losses),
    averageRr: mean(rrs),
    tradesWithRr: rrs.length,
  };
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

/** A CSV text cell. One starting with = + - @ is kept as text, so a spreadsheet never runs it. */
const textCell = (value: string): string => {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** CSV of the rows, for your log. Times are New York time. */
export function journalCsv(rows: JournalRow[]): string {
  const header = ['Date', 'Symbol', 'Direction', 'Size', 'Entry time (ET)', 'Entry', 'Stop', 'Exit time (ET)', 'Exit', 'PnL', 'RR', 'Note'];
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
    textCell(r.note ?? ''),
  ].join(','));
  return [header.join(','), ...lines].join('\n') + '\n';
}
