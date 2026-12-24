/** The order ticket sizes from your dollar risk and stop, and shows the RR before you send. */
import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TradeDesk } from '../../src/components/tradeDesk/TradeDesk';
import { useAccountStore } from '../../src/store/useAccountStore';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';
import { BTCUSD_RULES, trainingProfile } from '../../src/lib/orderSimulator/profiles';
import type { Quote } from '../../src/lib/orderSimulator/types';

const SYMBOL = 'BTCUSD';
const tape: Quote[] = Array.from({ length: 5 }, (_, i) => ({ symbol: SYMBOL, bid: 100, ask: 100.5, replayMs: i * 1000, seq: i + 1 }));

beforeEach(() => {
  useWorkspaceStore.setState({ riskPerTrade: null });
  useAccountStore.getState().configure({ instruments: [BTCUSD_RULES], profile: trainingProfile(), sessionId: 'risk-ui' });
  useAccountStore.getState().registerTape(SYMBOL, tape);
  useAccountStore.getState().advanceTo(0, 'PLAY');
});

describe('ticket risk sizing', () => {
  it('fills the size from the dollar risk and the stop, and shows risk and RR', () => {
    render(<TradeDesk symbol={SYMBOL} onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('ticket-risk'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Stop loss level/), { target: { value: '98.5' } }); // 2.00 below the 100.50 ask
    fireEvent.change(screen.getByLabelText(/Take profit level/), { target: { value: '106.5' } }); // 6.00 above it
    const use = screen.getByTestId('ticket-use-risk-size');
    expect(use).toHaveTextContent(/Use [\d.]+ shares/);
    fireEvent.click(use);
    const size = Number((screen.getByLabelText(/Quantity/) as HTMLInputElement).value);
    expect(size).toBeGreaterThan(0);
    expect(size * 2).toBeLessThanOrEqual(100 + 1e-9);
    expect(screen.getByTestId('ticket-rr')).toHaveTextContent('3.00');
    expect(screen.getByTestId('ticket-risk-at-size').textContent).toMatch(/^\$\d+\.\d{2}$/);
    // The dollar risk is remembered for next time.
    expect(useWorkspaceStore.getState().riskPerTrade).toBe(100);
  });

  it('warns when the stop is on the wrong side', () => {
    render(<TradeDesk symbol={SYMBOL} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Stop loss level/), { target: { value: '101' } });
    expect(screen.getByTestId('ticket-risk-problem')).toHaveTextContent('For a buy, the stop loss must be below the entry.');
  });
});
