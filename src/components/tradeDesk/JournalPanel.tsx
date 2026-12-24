import React, { useEffect, useMemo, useState } from 'react';
import { useJournalStore } from '../../store/useJournalStore';
import { journalCsv, journalStats, journalTime, type JournalRow } from '../../lib/tradeJournal';

const EMPTY: JournalRow[] = [];
/** Rows drawn at once; the totals and the export always cover all of them. */
const MAX_ROWS = 200;

const cell: React.CSSProperties = { padding: '3px 4px', fontSize: '11px', whiteSpace: 'nowrap' };
const button = (on: boolean): React.CSSProperties => ({
  background: 'transparent', color: on ? '#e2e8f0' : '#64748b', border: '1px solid #334155', borderRadius: 4,
  padding: '3px 8px', fontSize: '11px', cursor: on ? 'pointer' : 'default',
});
const tint = (n: number) => (n >= 0 ? '#22c55e' : '#ef4444');
const money = (n: number | null) => (n === null ? '–' : n.toFixed(2));

function Note({ row }: { row: JournalRow }) {
  const setNote = useJournalStore((s) => s.setNote);
  const [text, setText] = useState(row.note ?? '');
  useEffect(() => setText(row.note ?? ''), [row.note]);
  return (
    <input
      data-testid="journal-note"
      aria-label={`Note on ${row.symbol} at ${journalTime(row.entryMs)}`}
      placeholder="Add a note"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => setNote(row.date, row.key, text)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      style={{ width: '100%', background: 'transparent', border: 'none', color: '#cbd5e1', fontSize: '11px', padding: '0 4px 4px' }}
    />
  );
}

/** Your finished practice trades: this day or every day, with totals, notes and a CSV export. */
export function JournalPanel() {
  const date = useJournalStore((s) => s.currentDate);
  const byDate = useJournalStore((s) => s.byDate);
  const clearDate = useJournalStore((s) => s.clearDate);
  const [allDays, setAllDays] = useState(false);

  // One day reads in the order you traded it; all days start with the latest.
  const rows = useMemo(
    () => (allDays ? Object.values(byDate).flat().sort((a, b) => b.entryMs - a.entryMs) : byDate[date] ?? EMPTY),
    [allDays, byDate, date],
  );
  const stats = useMemo(() => journalStats(rows), [rows]);

  const exportCsv = () => {
    const oldestFirst = [...rows].sort((a, b) => a.entryMs - b.entryMs);
    const url = URL.createObjectURL(new Blob([journalCsv(oldestFirst)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `practice-trades-${allDays ? 'all' : date}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const stat = (label: string, value: React.ReactNode, testid: string, title?: string) => (
    <div title={title}>
      <dt style={{ fontSize: '10px', color: '#94a3b8' }}>{label}</dt>
      <dd data-testid={testid} style={{ margin: 0, fontSize: '12px', fontWeight: 600 }}>{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="journal-heading" data-testid="journal-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <h3 id="journal-heading" style={{ margin: 0, fontSize: '12px' }}>Practice trades {allDays ? '· all days' : date ? `· ${date}` : ''}</h3>
      <div style={{ display: 'flex', gap: '6px' }}>
        <select
          data-testid="journal-period"
          aria-label="Journal period"
          value={allDays ? 'all' : 'day'}
          onChange={(e) => setAllDays(e.target.value === 'all')}
          style={{ background: '#0f172a', color: '#e2e8f0', border: '1px solid #334155', borderRadius: 4, fontSize: '11px', padding: '3px 4px', marginRight: 'auto' }}
        >
          <option value="day">This day</option>
          <option value="all">All days</option>
        </select>
        <button type="button" data-testid="journal-export" disabled={rows.length === 0} onClick={exportCsv} style={button(rows.length > 0)}>
          Export CSV
        </button>
        {!allDays && (
          <button type="button" data-testid="journal-clear" disabled={rows.length === 0}
            onClick={() => { if (window.confirm(`Delete the ${rows.length} saved practice trades for ${date}?`)) clearDate(date); }}
            style={button(rows.length > 0)}>
            Clear day
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p style={{ margin: 0, fontSize: '11px', color: '#94a3b8' }}>
          {allDays ? 'No finished trades yet.' : 'No finished trades for this day yet.'} Closed trades show here and stay after a reload.
        </p>
      ) : (
        <>
          <dl aria-label="Journal totals" style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px 8px', background: '#0f172a', border: '1px solid #334155', borderRadius: 4, padding: '6px 8px' }}>
            {stat('Total', <span style={{ color: tint(stats.total) }}>{money(stats.total)}</span>, 'journal-total')}
            {stat('Win rate', `${Math.round(stats.winRate! * 100)}% (${stats.wins} of ${stats.trades})`, 'journal-winrate')}
            {stat('Average RR', stats.averageRr === null ? '–' : `${stats.averageRr.toFixed(2)}${stats.tradesWithRr < stats.trades ? ` (over ${stats.tradesWithRr})` : ''}`, 'journal-rr', 'Over the trades that had a stop loss')}
            {stat('Average win', money(stats.averageWin), 'journal-avg-win')}
            {stat('Average loss', money(stats.averageLoss), 'journal-avg-loss')}
          </dl>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr style={{ color: '#94a3b8', textAlign: 'left' }}>
                <th style={cell}>Stock</th><th style={cell}>Side</th><th style={cell}>In (ET)</th><th style={cell}>Entry</th>
                <th style={cell}>Exit</th><th style={cell}>PnL</th><th style={cell}>RR</th>
              </tr>
            </thead>
            {rows.slice(0, MAX_ROWS).map((r, i) => (
              <tbody key={r.key} style={{ borderBottom: '1px solid #1e293b' }}>
                {allDays && r.date !== rows[i - 1]?.date && (
                  <tr><td colSpan={7} data-testid="journal-date" style={{ ...cell, color: '#94a3b8', fontWeight: 600, paddingTop: 8 }}>{r.date}</td></tr>
                )}
                <tr data-testid="journal-row">
                  <td style={cell}>{r.symbol}</td>
                  <td style={cell}>{r.direction === 'LONG' ? 'Long' : 'Short'} {r.size}</td>
                  <td style={cell}>{journalTime(r.entryMs)}</td>
                  <td style={cell}>{r.entryPrice}</td>
                  <td style={cell}>{r.exitPrice}</td>
                  <td style={{ ...cell, color: tint(r.pnl) }}>{r.pnl.toFixed(2)}</td>
                  <td style={cell}>{r.rr === null ? '–' : r.rr.toFixed(2)}</td>
                </tr>
                <tr><td colSpan={7} style={{ padding: 0 }}><Note row={r} /></td></tr>
              </tbody>
            ))}
          </table>
          {rows.length > MAX_ROWS && (
            <div style={{ fontSize: '11px', color: '#94a3b8' }}>Showing the latest {MAX_ROWS} of {rows.length}. The totals and the CSV cover all of them.</div>
          )}
        </>
      )}
    </section>
  );
}
