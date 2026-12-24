/** Practice trades are kept per date after a reload, with RR and a CSV export. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { journalRows, journalCsv, journalStats } from '../../src/lib/tradeJournal';
import { useJournalStore } from '../../src/store/useJournalStore';
import { JournalPanel } from '../../src/components/tradeDesk/JournalPanel';

const ms = (iso: string) => new Date(iso).getTime();

const state: any = {
  positions: [
    { positionId: 'P1', symbol: 'NVDA', direction: 'LONG', size: 10, entryPrice: 130, entryReplayMs: ms('2026-12-17T14:35:00Z'), entryFillId: 'F1', openSize: 0, realizedPnl: 15, state: 'CLOSED' },
    { positionId: 'P2', symbol: 'NVDA', direction: 'SHORT', size: 5, entryPrice: 131, entryReplayMs: ms('2026-12-17T14:50:00Z'), entryFillId: 'F3', openSize: 5, realizedPnl: 0, state: 'OPEN' },
  ],
  fills: [
    { fillId: 'F1', positionId: 'P1', quantity: 10, price: 130, replayMs: ms('2026-12-17T14:35:00Z') },
    { fillId: 'F2', positionId: 'P1', quantity: 10, price: 131.5, replayMs: ms('2026-12-17T14:45:00Z') },
    { fillId: 'F3', positionId: 'P2', quantity: 5, price: 131, replayMs: ms('2026-12-17T14:50:00Z') },
  ],
  orders: [
    { orderId: 'S2', positionId: 'P1', purpose: 'STOP_LOSS', level: 129.25, submittedAt: 2 },
    { orderId: 'S1', positionId: 'P1', purpose: 'STOP_LOSS', level: 129.5, submittedAt: 1 },
  ],
};

describe('journalRows', () => {
  it('lists closed trades only, with exit, PnL and RR against the first stop', () => {
    const rows = journalRows(state, '2026-12-17');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: 'NVDA', direction: 'LONG', size: 10, entryPrice: 130, exitPrice: 131.5, stopPrice: 129.5, pnl: 15, rr: 3 });
  });
  it('has no RR without a stop', () => {
    const rows = journalRows({ ...state, orders: [] }, '2026-12-17');
    expect(rows[0].rr).toBeNull();
    expect(rows[0].stopPrice).toBeNull();
  });
  it('CSV gives New York times', () => {
    const csv = journalCsv(journalRows(state, '2026-12-17'));
    expect(csv.split('\n')[0]).toBe('Date,Symbol,Direction,Size,Entry time (ET),Entry,Stop,Exit time (ET),Exit,PnL,RR,Note');
    expect(csv.split('\n')[1]).toBe('2026-12-17,NVDA,LONG,10,09:35:00,130,129.5,09:45:00,131.5,15.00,3.00,');
  });
});

describe('useJournalStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useJournalStore.setState({ byDate: {}, currentDate: '' });
  });

  it('keeps trades per date in the browser and does not double count a re-read', () => {
    const rows = journalRows(state, '2026-12-17');
    useJournalStore.getState().record(rows);
    useJournalStore.getState().record(rows);
    expect(useJournalStore.getState().byDate['2026-12-17']).toHaveLength(1);
    const saved = JSON.parse(localStorage.getItem('market-rewind-journal-v1') || '{}');
    expect(saved.state.byDate['2026-12-17'][0].symbol).toBe('NVDA');
    expect(saved.state.currentDate).toBeUndefined();
  });

  it('the Journal tab shows the day\'s trades and can clear them after asking', () => {
    useJournalStore.getState().record(journalRows(state, '2026-12-17'));
    useJournalStore.getState().setCurrentDate('2026-12-17');
    const { getAllByTestId, getByTestId, queryAllByTestId } = render(<JournalPanel />);
    expect(getAllByTestId('journal-row')).toHaveLength(1);

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(getByTestId('journal-clear'));
    expect(getAllByTestId('journal-row')).toHaveLength(1);
    confirm.mockReturnValue(true);
    fireEvent.click(getByTestId('journal-clear'));
    expect(queryAllByTestId('journal-row')).toHaveLength(0);
    confirm.mockRestore();
  });
});

describe('totals, notes and all days', () => {
  const row = (date: string, pnl: number, rr: number | null, key = `${date}|${pnl}`) =>
    ({ key, date, symbol: 'NVDA', direction: 'LONG', size: 1, entryMs: ms(`${date}T15:00:00Z`), entryPrice: 1, exitMs: 0, exitPrice: 1, stopPrice: null, pnl, rr }) as any;
  beforeEach(() => {
    localStorage.clear();
    useJournalStore.setState({ byDate: {}, currentDate: '2026-12-17' });
  });

  it('works out the totals; a flat trade is neither a win nor a loss', () => {
    expect(journalStats([row('2026-12-17', 30, 2), row('2026-12-17', -10, -1), row('2026-12-17', 10, null), row('2026-12-17', 0, null)])).toEqual({
      trades: 4, wins: 2, losses: 1, winRate: 0.5, total: 30, averageWin: 20, averageLoss: -10, averageRr: 0.5, tradesWithRr: 2,
    });
    expect(journalStats([])).toMatchObject({ winRate: null, averageWin: null, averageRr: null });
  });

  it('keeps a note when the account is read again, and exports it safely', () => {
    const rows = journalRows(state, '2026-12-17');
    useJournalStore.getState().record(rows);
    useJournalStore.getState().setCurrentDate('2026-12-17');
    const { getByTestId } = render(<JournalPanel />);
    fireEvent.change(getByTestId('journal-note'), { target: { value: '=chased, late' } });
    fireEvent.blur(getByTestId('journal-note'));
    useJournalStore.getState().record(rows);
    const saved = useJournalStore.getState().byDate['2026-12-17'];
    expect(saved[0].note).toBe('=chased, late');
    expect(journalCsv(saved)).toContain(`,"'=chased, late"`);
    useJournalStore.getState().setNote('2026-12-17', saved[0].key, '  ');
    expect('note' in useJournalStore.getState().byDate['2026-12-17'][0]).toBe(false);
  });

  it('All days adds up every day, latest first, and cannot clear a day', () => {
    useJournalStore.getState().record([row('2026-12-16', 5, null), row('2026-12-17', -2, null)]);
    const { getByTestId, getAllByTestId, queryByTestId } = render(<JournalPanel />);
    expect(getByTestId('journal-total').textContent).toBe('-2.00');
    fireEvent.change(getByTestId('journal-period'), { target: { value: 'all' } });
    expect(getByTestId('journal-total').textContent).toBe('3.00');
    expect(getByTestId('journal-winrate').textContent).toBe('50% (1 of 2)');
    expect(getAllByTestId('journal-date').map((d) => d.textContent)).toEqual(['2026-12-17', '2026-12-16']);
    expect(queryByTestId('journal-clear')).toBeNull();
  });
});
