/**
 * PREMARKET-QUOTE-01 (docs/HANDOVER-premarket-price-mismatch.md): a symbol that has 1-minute bars
 * but no tick yet at the playhead still gets a quote, so every chart on it reads the same price.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import type { RawBar, MarketTick } from '../../src/types';

const ms = (iso: string) => new Date(iso).getTime();

// Times are UTC; 14:10Z is 09:10 ET on Dec 17.
const aaplBars: RawBar[] = [
  { time: '2026-12-17 14:09:00', open: 327.0, high: 327.3, low: 326.9, close: 327.2, volume: 100, session: 'PRE' },
  { time: '2026-12-17 14:10:00', open: 327.2, high: 327.4, low: 327.1, close: 327.17, volume: 100, session: 'PRE' },
];
const nvdaBars: RawBar[] = [
  { time: '2026-12-17 14:09:00', open: 129.7, high: 129.9, low: 129.6, close: 129.83, volume: 100, session: 'PRE' },
  { time: '2026-12-17 14:10:00', open: 129.83, high: 130.3, low: 129.8, close: 130.2, volume: 100, session: 'PRE' },
];
const aaplTick = (iso: string, price: number): MarketTick => ({ time: iso, price, volume: 1, symbol: 'AAPL', session: 'PRE', bid: price - 0.01, ask: price + 0.01 } as MarketTick);
const nvdaTick = (iso: string, price: number): MarketTick => ({ time: iso, price, volume: 1, symbol: 'NVDA', session: 'PRE', bid: price - 0.01, ask: price + 0.01 } as MarketTick);

function load(ticks: MarketTick[]) {
  const s = usePlaybackStore.getState();
  s.reset();
  s.setMasterData(aaplBars);
  s.setBarsBySymbol({ AAPL: aaplBars, NVDA: nvdaBars });
  s.setBufferedTicks(ticks);
}

describe('PREMARKET-QUOTE-01: a quote for every symbol with bars, before its first tick', () => {
  beforeEach(() => usePlaybackStore.getState().reset());

  it('a seek gives a second symbol a quote from its own bars when it has no tick yet', () => {
    // AAPL ticks before the playhead; NVDA's first print is after it (09:10:03).
    load([aaplTick('2026-12-17T14:09:30Z', 327.16), nvdaTick('2026-12-17T14:10:03Z', 129.9)]);
    usePlaybackStore.getState().seekTickTime(ms('2026-12-17T14:10:00Z'));

    const latest = usePlaybackStore.getState().latestTickBySymbol;
    expect(latest.AAPL?.price).toBe(327.16); // the real tick
    expect(latest.NVDA).toBeDefined();
    expect(latest.NVDA.isSynthesized).toBe(true);
    // At the very start of the 09:10 bar the stand-in price is that bar's open.
    expect(latest.NVDA.price).toBe(129.83);
    expect(latest.NVDA.session).toBe('PRE');
  });

  it('also works when the playhead is before every tick (no-tick branch of the seek)', () => {
    load([aaplTick('2026-12-17T14:20:00Z', 327.5), nvdaTick('2026-12-17T14:20:00Z', 131)]);
    usePlaybackStore.getState().seekTickTime(ms('2026-12-17T14:10:00Z'));
    const latest = usePlaybackStore.getState().latestTickBySymbol;
    expect(latest.NVDA?.price).toBe(129.83);
  });

  it('a real tick replaces the stand-in quote once it prints', () => {
    load([aaplTick('2026-12-17T14:09:30Z', 327.16), nvdaTick('2026-12-17T14:10:03Z', 129.9)]);
    const s = usePlaybackStore.getState();
    s.seekTickTime(ms('2026-12-17T14:10:00Z'));
    s.advanceSimulationTime(ms('2026-12-17T14:10:05Z'));
    const nvda = usePlaybackStore.getState().latestTickBySymbol.NVDA;
    expect(nvda.isSynthesized).toBeFalsy();
    expect(nvda.price).toBe(129.9);
  });

  it('bars that arrive after the seek still quote their symbol at the playhead', () => {
    const s = usePlaybackStore.getState();
    s.reset();
    s.setMasterData(aaplBars);
    s.setBarsBySymbol({ AAPL: aaplBars });
    s.setBufferedTicks([aaplTick('2026-12-17T14:09:30Z', 327.16)]);
    s.seekTickTime(ms('2026-12-17T14:10:00Z'));
    expect(usePlaybackStore.getState().latestTickBySymbol.NVDA).toBeUndefined();

    s.addSymbolBars('NVDA', nvdaBars);
    expect(usePlaybackStore.getState().latestTickBySymbol.NVDA?.price).toBe(129.83);
  });

  it('gives no quote before a symbol\'s first bar', () => {
    load([aaplTick('2026-12-17T14:08:30Z', 327.1)]);
    usePlaybackStore.getState().seekTickTime(ms('2026-12-17T14:08:45Z'));
    expect(usePlaybackStore.getState().latestTickBySymbol.NVDA).toBeUndefined();
  });

  it('a frame with nothing new keeps the same quote map (no extra re-renders)', () => {
    load([aaplTick('2026-12-17T14:09:30Z', 327.16), nvdaTick('2026-12-17T14:09:40Z', 129.85)]);
    const s = usePlaybackStore.getState();
    s.seekTickTime(ms('2026-12-17T14:09:50Z'));
    const before = usePlaybackStore.getState().latestTickBySymbol;
    s.advanceSimulationTime(ms('2026-12-17T14:09:51Z'));
    expect(usePlaybackStore.getState().latestTickBySymbol).toBe(before);
  });
});
