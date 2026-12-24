import { describe, it, expect, beforeEach } from 'vitest';
import { ReplaySession } from '../../src/lib/orderSimulator/replay';
import { quotesFromTicks, syncSessionToPlayback, type PlaybackSnapshot } from '../../src/lib/orderSimulator/playbackBridge';
import { BTCUSD_RULES, trainingProfile } from '../../src/lib/orderSimulator/profiles';
import { useAccountStore } from '../../src/store/useAccountStore';
import type { MarketTick } from '../../src/types';

/**
 * Regression for ISSUES-2026-12-18 O1: simulated trading never filled or priced in the app.
 *
 * Two faults together:
 *  1. Choosing a session date earlier than the default moved the playhead back without a seek epoch.
 *     The bridge refused that move, so the account stayed in the future and the next play frame threw
 *     inside the playback loop, stopping playback after one frame.
 *  2. A MARKET order fills when its latency runs out, often on a frame that delivers no new quote.
 *     The account store did not publish such frames, so the fill never reached the UI.
 */

const SYMBOL = 'BTCUSD';
const START = Date.UTC(2026, 8, 25, 13, 30, 0);

function ticks(count: number, stepMs: number): MarketTick[] {
  return Array.from({ length: count }, (_, i) => ({
    time: new Date(START + i * stepMs).toISOString(),
    symbol: SYMBOL,
    price: 82_900 + i,
    volume: 1,
    session: 'REG',
  }));
}

function snap(currentTime: number, seekEpoch: number, isPaused = false): PlaybackSnapshot {
  return { currentTime, currentTickIndex: 0, currentTick: null, bufferedTicks: [], seekEpoch, isPaused };
}

describe('account follows the playhead', () => {
  it('rebranches when the playhead moves back without a seek epoch, instead of refusing', () => {
    const session = new ReplaySession({ sessionId: 's', instruments: [BTCUSD_RULES], profile: trainingProfile(), startMs: 0 });
    const later = START + 90 * 86_400_000;
    syncSessionToPlayback(session, snap(START, 0), snap(later, 1));
    expect(session.nowMs).toBe(later);

    const back = syncSessionToPlayback(session, snap(later, 1), snap(START, 1, true));
    expect(back.acted).toBe(true);
    expect(back.reason).toBe('SEEK_BACKWARD');
    expect(session.nowMs).toBe(START);

    // The next ordinary play frame must not throw.
    expect(() => syncSessionToPlayback(session, snap(START, 1), snap(START + 16, 1))).not.toThrow();
  });

  describe('store', () => {
    beforeEach(() => {
      useAccountStore.getState().configure({ instruments: [BTCUSD_RULES], profile: trainingProfile(), sessionId: 'follow' });
    });

    it('prices the ticket from the last tick before the playhead when the tape arrives late', () => {
      const store = useAccountStore.getState();
      // The playhead settles between two ticks, then the tape loads.
      store.syncFromPlayback(null, snap(START + 500, 1, true));
      store.registerTape(SYMBOL, quotesFromTicks(ticks(5, 1_000), SYMBOL, BTCUSD_RULES));
      const { state, session } = useAccountStore.getState();
      expect(state.lastQuoteBySymbol[SYMBOL]?.bid).toBe(82_900);
      expect(session.nowMs).toBe(START + 500);
      // The next tick is still delivered as usual.
      store.syncFromPlayback(snap(START + 500, 1), snap(START + 1_000, 1));
      expect(useAccountStore.getState().state.lastQuoteBySymbol[SYMBOL]?.bid).toBe(82_901);
    });

    it('publishes a MARKET fill that lands on a frame with no new quote', () => {
      const store = useAccountStore.getState();
      store.syncFromPlayback(null, snap(START, 1, true));
      // Quotes ten seconds apart, frames of 16ms: the fill lands between quotes.
      store.registerTape(SYMBOL, quotesFromTicks(ticks(30, 10_000), SYMBOL, BTCUSD_RULES));
      const opened = store.openPosition({ symbol: SYMBOL, side: 'BUY', size: 1 });
      expect(opened.ok).toBe(true);
      const revisionAtSubmit = useAccountStore.getState().entityRevision;

      let t = START;
      for (let frame = 0; frame < 1500; frame++) {
        const next = t + 16;
        useAccountStore.getState().syncFromPlayback(snap(t, 1), snap(next, 1));
        t = next;
      }

      const published = useAccountStore.getState();
      expect(published.session.state().positions.filter((p) => p.state === 'OPEN')).toHaveLength(1);
      // What React reads must agree with the session, and the entity revision must have moved.
      expect(published.state.positions.filter((p) => p.state === 'OPEN')).toHaveLength(1);
      expect(published.entityRevision).toBeGreaterThan(revisionAtSubmit);
    });
  });
});

describe('account view cost (O5)', () => {
  it('reuses the event and fill copies until something new happens', () => {
    const session = new ReplaySession({ sessionId: 'v', instruments: [BTCUSD_RULES], profile: trainingProfile(), startMs: 0 });
    session.replaceTape(SYMBOL, quotesFromTicks(ticks(30, 1_000), SYMBOL, BTCUSD_RULES));
    session.advanceTo(START + 2_000);
    session.submitOrder({ symbol: SYMBOL, side: 'BUY', type: 'MARKET', size: 1 });
    session.advanceTo(START + 10_000);

    const a = session.state();
    const b = session.state();
    expect(b.events).toBe(a.events);
    expect(b.fills).toBe(a.fills);
    expect(a.fills.length).toBe(1);

    session.submitOrder({ symbol: SYMBOL, side: 'SELL', type: 'MARKET', size: 1 });
    session.advanceTo(START + 20_000);
    const c = session.state();
    expect(c.events).not.toBe(a.events);
    expect(c.events.length).toBeGreaterThan(a.events.length);
    expect(a.fills.length).toBe(1); // an earlier view never changes under its reader
  });
});
