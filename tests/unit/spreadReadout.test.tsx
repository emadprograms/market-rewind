/** The spread under a chart's order size: real quotes only, for that chart's own symbol. */
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { quotedSpread, formatSpread } from '../../src/lib/spread';
import { synthesizeTicksFromBars } from '../../src/lib/tickSynthesizer';
import { SpreadReadout } from '../../src/components/SpreadReadout';
import { TradeControls } from '../../src/components/TradeControls';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';
import type { MarketTick } from '../../src/types';

const tick = (time: string, symbol: string, bid?: number, ask?: number): MarketTick =>
  ({ time: `2026-12-18 ${time}`, symbol, price: 100, volume: 1, bid, ask, session: 'REG' });

describe('quotedSpread', () => {
  it('is ask minus bid, without floating point noise', () => {
    expect(quotedSpread(tick('15:00:00', 'NVDA', 180.1, 180.14))).toBe(0.04);
    expect(quotedSpread(tick('15:00:00', 'NVDA', 180.1, 180.1))).toBe(0);
  });
  it('is unknown without a real two-sided quote', () => {
    expect(quotedSpread(null)).toBeNull();
    expect(quotedSpread(tick('15:00:00', 'NVDA'))).toBeNull();
    expect(quotedSpread(tick('15:00:00', 'NVDA', 180.1))).toBeNull();
    expect(quotedSpread(tick('15:00:00', 'NVDA', 180.2, 180.1))).toBeNull();
    expect(quotedSpread({ ...tick('15:00:00', 'NVDA', 180, 180.02), isSynthesized: true })).toBeNull();
  });
  it('never reports the made-up cent either side of a tick built from bars', () => {
    const [made] = synthesizeTicksFromBars([{ time: '2026-12-18 15:00:00', open: 180, high: 181, low: 179, close: 180.5, volume: 10, session: 'REG' }], 'NVDA');
    expect(made.ask).toBeGreaterThan(made.bid!);
    expect(quotedSpread(made)).toBeNull();
  });
});

it('formatSpread shows cents, and smaller steps only when the quote has them', () => {
  expect(formatSpread(0.04)).toBe('0.04');
  expect(formatSpread(1.5)).toBe('1.50');
  expect(formatSpread(0)).toBe('0.00');
  expect(formatSpread(0.005)).toBe('0.005');
  expect(formatSpread(null)).toBe('–');
});

describe('SpreadReadout', () => {
  beforeEach(() => {
    usePlaybackStore.getState().reset();
    usePlaybackStore.getState().setBufferedTicks([
      tick('15:00:00', 'NVDA', 180, 180.02),
      tick('15:00:01', 'MSFT', 400, 400.1),
      tick('15:00:05', 'NVDA', 180, 180.06),
    ]);
  });

  it('follows the playhead for its own symbol, and not another chart\'s', () => {
    act(() => usePlaybackStore.getState().seekTickTime(isoToMs('2026-12-18 15:00:02')));
    render(<SpreadReadout ticker="NVDA" />);
    expect(screen.getByTestId('chart-spread')).toHaveTextContent(/^0\.02$/);
    act(() => usePlaybackStore.getState().advanceSimulationTime(isoToMs('2026-12-18 15:00:06')));
    expect(screen.getByTestId('chart-spread')).toHaveTextContent(/^0\.06$/);
    act(() => usePlaybackStore.getState().seekTickTime(isoToMs('2026-12-18 15:00:02')));
    expect(screen.getByTestId('chart-spread')).toHaveTextContent(/^0\.02$/);
  });

  it('shows a dash for a symbol with no quote yet', () => {
    act(() => usePlaybackStore.getState().seekTickTime(isoToMs('2026-12-18 15:00:02')));
    render(<SpreadReadout ticker="AAPL" />);
    expect(screen.getByTestId('chart-spread')).toHaveTextContent('–');
  });

  it('sits under the order size, between BUY and SELL', () => {
    act(() => usePlaybackStore.getState().seekTickTime(isoToMs('2026-12-18 15:00:02')));
    render(<TradeControls tradeSize={100} setTradeSize={() => {}} placeOrder={() => {}} symbol="NVDA" />);
    const size = screen.getByDisplayValue('100').parentElement!;
    expect(size).toContainElement(screen.getByTestId('chart-spread'));
    expect(size.previousElementSibling).toHaveTextContent('BUY');
    expect(size.nextElementSibling).toHaveTextContent('SELL');
  });
});
