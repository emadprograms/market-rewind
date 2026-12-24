/** Trade hotkeys and stop to breakeven, like the terminal. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderHook, act, render, fireEvent } from '@testing-library/react';
import { tradeKeyFor } from '../../src/hooks/useKeyboardShortcuts';
import { useTradeManager } from '../../src/hooks/useTradeManager';
import { useAccountStore } from '../../src/store/useAccountStore';
import { BTCUSD_RULES, trainingProfile } from '../../src/lib/orderSimulator/profiles';
import { TradeBadge } from '../../src/components/TradeBadge';
import type { Quote } from '../../src/lib/orderSimulator/types';

const SYMBOL = 'BTCUSD';

describe('tradeKeyFor', () => {
  const k = (code: string, extra: Partial<KeyboardEvent> = {}) =>
    tradeKeyFor({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, code, ...extra } as any);
  it('maps the terminal\'s chords by key position', () => {
    expect(k('KeyQ')).toBe('buy');
    expect(k('KeyW')).toBe('buyHalf');
    expect(k('KeyA')).toBe('sell');
    expect(k('KeyS')).toBe('sellHalf');
    expect(k('KeyB')).toBe('breakeven');
    expect(k('KeyF', { shiftKey: true })).toBe('closeAll');
    expect(k('KeyX', { shiftKey: true })).toBe('flatten');
    expect(k('KeyX')).toBeNull();
  });
  it('ignores other chords', () => {
    expect(k('KeyF')).toBeNull();
    expect(k('KeyQ', { ctrlKey: true })).toBeNull();
    expect(k('KeyQ', { metaKey: true })).toBeNull();
    expect(k('KeyJ')).toBeNull();
    expect(tradeKeyFor({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, code: 'KeyQ' } as any)).toBeNull();
  });
});

describe('useTradeManager hotkey commands', () => {
  // Bid rises from 100.00 by 0.05 a second; ask is 0.50 above.
  const tape: Quote[] = Array.from({ length: 200 }, (_, i) => {
    const bid = Math.round((100 + i * 0.05) * 100) / 100;
    return { symbol: SYMBOL, bid, ask: Math.round((bid + 0.5) * 100) / 100, replayMs: i * 1000, seq: i + 1 };
  });

  beforeEach(() => {
    useAccountStore.getState().configure({ instruments: [BTCUSD_RULES], profile: trainingProfile(), sessionId: 'hotkeys' });
    useAccountStore.getState().registerTape(SYMBOL, tape);
    useAccountStore.getState().advanceTo(0, 'PLAY');
  });

  const mount = () => renderHook(() => useTradeManager({ chartContainerRef: { current: null }, priceSeriesRef: { current: null }, ticker: SYMBOL } as any));
  const advance = (ms: number) => act(() => { useAccountStore.getState().advanceTo(ms, 'PLAY'); });

  it('buys half the chart size', () => {
    const { result } = mount();
    act(() => { result.current.setTradeSize(BTCUSD_RULES.minSize * 4); });
    let sent: any;
    act(() => { sent = result.current.placeOrderSized('long', 0.5); });
    expect(sent.ok).toBe(true);
    expect(sent.size).toBeCloseTo(BTCUSD_RULES.minSize * 2, 6);
  });

  it('moves the stop to the entry only once price is past it, and keeps the take profit', () => {
    const { result } = mount();
    act(() => {
      useAccountStore.getState().openPosition({ symbol: SYMBOL, side: 'BUY', size: BTCUSD_RULES.minSize, stopLoss: 95, takeProfit: 120 });
    });
    advance(5_000);
    const pos = useAccountStore.getState().state.positions.find((p) => p.state === 'OPEN')!;
    expect(pos).toBeDefined();

    // Right after the fill the bid is still below the entry (the entry paid the ask).
    let report: any;
    act(() => { report = result.current.moveStopsToBreakeven(); });
    expect(report.moved).toBe(0);
    expect(report.message).toMatch(/isn't past the entry yet/);

    advance(60_000); // bid now well above the entry
    act(() => { report = result.current.moveStopsToBreakeven(); });
    expect(report.moved).toBe(1);
    advance(61_000);
    const live = useAccountStore.getState().state;
    const p = live.positions.find((x) => x.positionId === pos.positionId)!;
    const sl = live.orders.find((o) => o.orderId === p.slOrderId)!;
    const tp = live.orders.find((o) => o.orderId === p.tpOrderId)!;
    expect(sl.level).toBe(p.entryPrice);
    expect(tp.level).toBe(120);

    // A second press leaves it alone.
    act(() => { report = result.current.moveStopsToBreakeven(); });
    expect(report.moved).toBe(0);
    expect(report.message).toMatch(/already had its stop at the entry/);
  });

  it('closes every open position', () => {
    const { result } = mount();
    act(() => {
      useAccountStore.getState().openPosition({ symbol: SYMBOL, side: 'BUY', size: BTCUSD_RULES.minSize });
      useAccountStore.getState().openPosition({ symbol: SYMBOL, side: 'BUY', size: BTCUSD_RULES.minSize });
    });
    advance(5_000);
    expect(useAccountStore.getState().state.positions.filter((p) => p.state === 'OPEN').length).toBeGreaterThan(0);
    let report: any;
    act(() => { report = result.current.closeAllPositions(); });
    expect(report.closed).toBeGreaterThan(0);
    advance(20_000);
    expect(useAccountStore.getState().state.positions.filter((p) => p.state === 'OPEN')).toHaveLength(0);
  });

  it('flattens everything: closes positions, cancels resting orders, and says what is already filling', () => {
    const { result } = mount();
    const { openPosition } = useAccountStore.getState();
    const size = BTCUSD_RULES.minSize;
    act(() => {
      openPosition({ symbol: SYMBOL, side: 'BUY', size, stopLoss: 95 });
      openPosition({ symbol: SYMBOL, side: 'BUY', type: 'LIMIT', level: 90, size });
    });
    advance(5_000);
    act(() => { openPosition({ symbol: SYMBOL, side: 'BUY', size }); }); // sent just now, not filled yet
    let report: any;
    act(() => { report = result.current.flattenEverything(); });
    expect(report).toMatchObject({ closed: 1, cancelled: 1 });
    expect(report.message).toBe('Closing 1 position. Cancelling 1 resting order. 1 order is already filling and may still open a position.');
    advance(20_000);
    const { orders, positions } = useAccountStore.getState().state;
    expect(orders.find((o) => o.type === 'LIMIT')!.state).toBe('CANCELLED');
    expect(positions.map((p) => p.state)).toEqual(['CLOSED', 'OPEN']);

    act(() => { result.current.flattenEverything(); });
    advance(40_000);
    act(() => { report = result.current.flattenEverything(); });
    expect(report.message).toBe('No open positions or resting orders.');
  });
});

describe('BE button on the position badge', () => {
  it('shows on a position and calls breakeven', () => {
    const onBreakeven = vi.fn();
    const { getByTestId } = render(
      <TradeBadge marker={{ id: 'p', epic: 'X', price: 100, direction: 'BUY', size: 1, type: 'POSITION' } as any} onBreakeven={onBreakeven} />
    );
    fireEvent.click(getByTestId('badge-breakeven'));
    expect(onBreakeven).toHaveBeenCalled();
  });
  it('is not on an order badge', () => {
    const { queryByTestId } = render(
      <TradeBadge marker={{ id: 'o', epic: 'X', price: 100, direction: 'BUY', size: 1, type: 'ORDER' } as any} onBreakeven={() => {}} />
    );
    expect(queryByTestId('badge-breakeven')).toBeNull();
  });
});
