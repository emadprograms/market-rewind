/** Practice trades are kept per date after a reload, with RR and a CSV export. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { journalRows, journalCsv } from '../../src/lib/tradeJournal';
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
    expect(csv.split('\n')[0]).toBe('Date,Symbol,Direction,Size,Entry time (ET),Entry,Stop,Exit time (ET),Exit,PnL,RR');
    expect(csv.split('\n')[1]).toBe('2026-12-17,NVDA,LONG,10,09:35:00,130,129.5,09:45:00,131.5,15.00,3.00');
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
