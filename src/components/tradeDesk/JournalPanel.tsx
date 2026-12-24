import React from 'react';
import { useJournalStore } from '../../store/useJournalStore';
import { journalCsv, journalTime, type JournalRow } from '../../lib/tradeJournal';

const EMPTY: JournalRow[] = [];

/** Your finished practice trades for the session date, kept after a reload, with a CSV export. */
export function JournalPanel() {
  const date = useJournalStore((s) => s.currentDate);
  const rows = useJournalStore((s) => s.byDate[s.currentDate] ?? EMPTY);
  const clearDate = useJournalStore((s) => s.clearDate);

  const exportCsv = () => {
    const blob = new Blob([journalCsv(rows)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `practice-trades-${date}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const total = rows.reduce((s, r) => s + r.pnl, 0);
  const cell: React.CSSProperties = { padding: '3px 4px', fontSize: '11px', borderBottom: '1px solid #1e293b', whiteSpace: 'nowrap' };

  return (
    <section aria-labelledby="journal-heading" data-testid="journal-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 id="journal-heading" style={{ margin: 0, fontSize: '12px' }}>Practice trades {date ? `· ${date}` : ''}</h3>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" data-testid="journal-export" disabled={rows.length === 0} onClick={exportCsv}
            style={{ background: '#1e293b', color: '#e2e8f0', border: '1px solid #334155', borderRadius: 4, padding: '3px 8px', fontSize: '11px', cursor: rows.length ? 'pointer' : 'default' }}>
            Export CSV
          </button>
          <button type="button" data-testid="journal-clear" disabled={rows.length === 0}
            onClick={() => { if (window.confirm(`Delete the ${rows.length} saved practice trades for ${date}?`)) clearDate(date); }}
            style={{ background: 'transparent', color: '#94a3b8', border: '1px solid #334155', borderRadius: 4, padding: '3px 8px', fontSize: '11px', cursor: rows.length ? 'pointer' : 'default' }}>
            Clear day
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p style={{ margin: 0, fontSize: '11px', color: '#94a3b8' }}>No finished trades for this day yet. Closed trades show here and stay after a reload.</p>
      ) : (
        <>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr style={{ color: '#94a3b8', textAlign: 'left' }}>
                <th style={cell}>Stock</th><th style={cell}>Side</th><th style={cell}>In (ET)</th><th style={cell}>Entry</th>
                <th style={cell}>Exit</th><th style={cell}>PnL</th><th style={cell}>RR</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-testid="journal-row">
                  <td style={cell}>{r.symbol}</td>
                  <td style={cell}>{r.direction === 'LONG' ? 'Long' : 'Short'} {r.size}</td>
                  <td style={cell}>{journalTime(r.entryMs)}</td>
                  <td style={cell}>{r.entryPrice}</td>
                  <td style={cell}>{r.exitPrice}</td>
                  <td style={{ ...cell, color: r.pnl >= 0 ? '#22c55e' : '#ef4444' }}>{r.pnl.toFixed(2)}</td>
                  <td style={cell}>{r.rr === null ? '–' : r.rr.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ fontSize: '11px', color: '#cbd5e1' }}>Total: <span style={{ color: total >= 0 ? '#22c55e' : '#ef4444' }}>{total.toFixed(2)}</span></div>
        </>
      )}
    </section>
  );
}
