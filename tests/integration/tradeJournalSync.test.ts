/** A trade opened and closed in the simulated account lands in the saved journal for the date. */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { quotesFromTicks, type PlaybackSnapshot } from '../../src/lib/orderSimulator/playbackBridge';
import { BTCUSD_RULES, trainingProfile } from '../../src/lib/orderSimulator/profiles';
import { useAccountStore } from '../../src/store/useAccountStore';
import { useJournalStore } from '../../src/store/useJournalStore';
import { useTradeJournalSync } from '../../src/hooks/useTradeJournalSync';
import type { MarketTick } from '../../src/types';

const SYMBOL = 'BTCUSD';
const START = Date.UTC(2026, 8, 25, 13, 30, 0);
const ticks: MarketTick[] = Array.from({ length: 400 }, (_, i) => ({
  time: new Date(START + i * 500).toISOString(), symbol: SYMBOL, price: 82_900 + i, volume: 1, session: 'REG',
}));
const snap = (currentTime: number, isPaused = false): PlaybackSnapshot =>
  ({ currentTime, currentTickIndex: 0, currentTick: null, bufferedTicks: [], seekEpoch: 1, isPaused });

function play(fromMs: number, frames: number): number {
  let t = fromMs;
  for (let i = 0; i < frames; i++) {
    useAccountStore.getState().syncFromPlayback(snap(t), snap(t + 16));
    t += 16;
  }
  return t;
}

describe('journal sync', () => {
  beforeEach(() => {
    localStorage.clear();
    useJournalStore.setState({ byDate: {}, currentDate: '' });
    useAccountStore.getState().configure({ instruments: [BTCUSD_RULES], profile: trainingProfile(), sessionId: 'journal' });
  });

  it('records the closed trade with its stop and RR', () => {
    renderHook(() => useTradeJournalSync('2026-09-25'));
    const store = useAccountStore.getState();
    store.syncFromPlayback(null, snap(START, true));
    store.registerTape(SYMBOL, quotesFromTicks(ticks, SYMBOL, BTCUSD_RULES));
    expect(store.openPosition({ symbol: SYMBOL, side: 'BUY', size: 1, stopLoss: 82_800 } as any).ok).toBe(true);
    let t = play(START, 300);
    const open = useAccountStore.getState().state.positions.find((p) => p.state === 'OPEN');
    expect(open).toBeDefined();
    expect(useJournalStore.getState().byDate['2026-09-25']).toBeUndefined();

    useAccountStore.getState().closePosition(open!.positionId as any);
    t = play(t, 600);

    const rows = useJournalStore.getState().byDate['2026-09-25'];
    expect(rows).toHaveLength(1);
    expect(rows[0].symbol).toBe(SYMBOL);
    expect(rows[0].stopPrice).toBe(82_800);
    expect(rows[0].rr).not.toBeNull();
    expect(rows[0].exitPrice).toBeGreaterThan(rows[0].entryPrice);
  });
});
