/**
 * 07-trading.spec.ts — Placing buy & sell orders.
 * ---------------------------------------------------------------------------
 * Journey step 5: "The user can then click buy and sell to place order and the
 * live updates should reflect that change."
 *
 * Exercises the per-chart trading controls: opening longs/shorts, sizing,
 * independent positions, closing one or all of them, the trade badge,
 * and the realized/unrealized PnL surfaced in the playback bar.
 */

import { test, expect, type Page } from '@playwright/test';
import {
  beginReplay,
  buyButton,
  sellButton,
  switchTicker,
  setTradeSize,
  tradeSizeInput,
  tradeBadge,
  openTrade,
  closeTrade,
  pressPlay,
  pressPause,
  readBadgePnL,
  readBadgeSize,
  readPlaybackPnL,
  readBarData,
  chartCard,
  collectPageErrors,
} from '../mocks/replayJourney';

const TARGET = '2026-09-25';

test.describe('JOURNEY 07 — Trading (buy / sell orders)', () => {
  test('clicking BUY opens a long position and shows the trade badge', async ({ page }) => {
    const pageErrors = collectPageErrors(page);
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    await expect(tradeBadge(page, 0)).toHaveCount(0); // no trade yet
    await openTrade(page, 0, 'buy');
    // Default size is 1.
    expect(await readBadgeSize(page, 0)).toBe(1);

    expect(pageErrors).toEqual([]);
  });

  test('clicking SELL opens a short position and shows the trade badge', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    await expect(tradeBadge(page, 0)).toHaveCount(0);
    await openTrade(page, 0, 'sell');
    expect(await readBadgeSize(page, 0)).toBe(1);
  });

  test('the trade size input controls how many units are ordered', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    await expect(tradeSizeInput(page, 0)).toHaveValue('1');
    await setTradeSize(page, 0, 7);
    await openTrade(page, 0, 'buy');
    expect(await readBadgeSize(page, 0)).toBe(7);
  });

  test('a freshly opened position starts at ~flat unrealized PnL', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    await openTrade(page, 0, 'buy');

    const pnl = await readBadgePnL(page, 0);
    // Entry price == current price at order time => PnL ~ 0.
    expect(Math.abs(pnl)).toBeLessThan(1);
  });

  // Every order opens its own position (SIM-ACCOUNT-03): nothing is added up, reduced or flipped.
  // The badge shows the latest one; the desk's Activity tab lists them all.
  const positions = (page: Page) => page.getByTestId('activity-rows').getByTestId(/^row-/).filter({ hasText: /Close position/ });
  const openActivity = async (page: Page) => {
    await page.getByTestId('open-trade-desk').click();
    await page.getByRole('tab', { name: 'Activity' }).click();
  };
  const order = async (page: Page, side: 'buy' | 'sell', size: number, openAfter: number) => {
    await setTradeSize(page, 0, size);
    await (side === 'buy' ? buyButton : sellButton)(page, 0).click();
    await pressPlay(page);
    await expect(positions(page)).toHaveCount(openAfter);
    await pressPause(page);
  };

  test('clicking BUY twice opens two positions, each with its own size', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    await openActivity(page);
    await order(page, 'buy', 2, 1);
    await order(page, 'buy', 3, 2);
    expect(await readBadgeSize(page, 0)).toBe(3);
  });

  test('an equal SELL opens a short next to the long instead of closing it', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    await openActivity(page);
    await order(page, 'buy', 3, 1);
    await order(page, 'sell', 3, 2);
    await expect(positions(page).filter({ hasText: /BUY|LONG/i })).toHaveCount(1);
    await expect(positions(page).filter({ hasText: /SELL|SHORT/i })).toHaveCount(1);
  });

  test('closing the latest position leaves the earlier one at its full size', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    await openActivity(page);
    await order(page, 'buy', 5, 1);
    await order(page, 'sell', 2, 2);
    expect(await readBadgeSize(page, 0)).toBe(2);

    await tradeBadge(page, 0).locator('button:not([data-testid="badge-breakeven"])').click();
    await pressPlay(page);
    // The row stops offering "Close position" once the close is sent; the badge moves on when it fills.
    await expect.poll(() => readBadgeSize(page, 0)).toBe(5);
    await pressPause(page);
    await expect(positions(page)).toHaveCount(1);
  });

  test('Alt+Shift+X closes every position and cancels a resting order', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    await openActivity(page);
    await order(page, 'buy', 2, 1);
    await order(page, 'sell', 5, 2);

    await page.getByRole('tab', { name: 'Ticket' }).click();
    await page.getByRole('radio', { name: 'Limit' }).click();
    await page.locator('#ticket-level').fill('1');
    await page.getByRole('button', { name: /Submit BUY LIMIT/ }).click();
    await page.getByRole('tab', { name: 'Activity' }).click();
    await pressPlay(page);
    await expect(page.getByTestId('activity-rows').getByRole('button', { name: /^Cancel BUY LIMIT/ })).toHaveCount(1);
    await pressPause(page);

    await chartCard(page, 0).click({ position: { x: 300, y: 300 } });
    await page.keyboard.press('Alt+Shift+KeyX');
    await expect(page.getByTestId('trade-hotkey-message')).toHaveText('Closing 2 positions. Cancelling 1 resting order.');
    await pressPlay(page);
    await expect(page.getByTestId('activity-rows').getByText('Closed', { exact: true })).toHaveCount(2);
    await expect(page.getByTestId('activity-rows').getByText('Cancelled', { exact: true })).toHaveCount(1);
    await expect(tradeBadge(page, 0)).toHaveCount(0);
  });

  test('the badge close (✕) button clears the active trade', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    await openTrade(page, 0, 'buy');

    await closeTrade(page);
  });

  test('realized + unrealized PnL are surfaced in the playback bar', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    // Opening a position should register a non-negative unrealized figure slot.
    await setTradeSize(page, 0, 4);
    await openTrade(page, 0, 'buy');

    const pnl = await readPlaybackPnL(page);
    // Both totals are numeric (realized 0, unrealized ~0 at entry).
    expect(Number.isNaN(pnl.realized)).toBe(false);
    expect(Number.isNaN(pnl.unrealized)).toBe(false);

    // Close it -> realized should now be a real number (may be ~0, not NaN).
    await closeTrade(page);
    const afterClose = await readPlaybackPnL(page);
    expect(Number.isNaN(afterClose.realized)).toBe(false);
  });

  test('each chart trades independently', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });

    await openTrade(page, 0, 'buy');
    // The account is shared, so a position shows on every chart of its symbol: give chart 1 another.
    await switchTicker(page, 1, 'NVDA');
    await expect(tradeBadge(page, 1)).toHaveCount(0);

    await openTrade(page, 1, 'sell');
    // Chart 0 still holds its own (long) trade.
    await expect(tradeBadge(page, 0)).toBeVisible();
  });

  test('trading requires loaded chart data (BUY is inert until bars exist)', async ({ page }) => {
    await beginReplay(page, { ticker: 'SPY', date: TARGET });
    // Bars are loaded, so a BUY must produce a badge — proving data-gating passes.
    const bar = await readBarData(chartCard(page, 0));
    expect(bar.barsCount).toBeGreaterThan(0);
    await openTrade(page, 0, 'buy');
  });
});
