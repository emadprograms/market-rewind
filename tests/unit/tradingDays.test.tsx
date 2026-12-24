/** Previous / next trading day: weekends and NYSE holidays are skipped. */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { stepTradingDay, isNyseTradingDay } from '../../src/lib/timezones';
import { PlaybackBar } from '../../src/components/PlaybackBar';

describe('stepTradingDay', () => {
  it('skips the weekend', () => {
    expect(stepTradingDay('2026-12-18', 1)).toBe('2026-12-21'); // Fri -> Mon
    expect(stepTradingDay('2026-12-21', -1)).toBe('2026-12-18');
  });
  it('skips NYSE holidays', () => {
    expect(stepTradingDay('2026-12-24', 1)).toBe('2026-12-28'); // Christmas Fri, then weekend
    expect(stepTradingDay('2026-11-25', 1)).toBe('2026-11-27'); // Thanksgiving
    expect(stepTradingDay('2027-01-04', -1)).toBe('2026-12-31'); // New Year's Day 2027
    expect(isNyseTradingDay('2026-07-03')).toBe(false); // Independence Day observed
    expect(isNyseTradingDay('2026-12-24')).toBe(true); // early close, still a trading day
  });
});

describe('PlaybackBar day buttons', () => {
  it('moves to the previous and next trading day', () => {
    const onChangeDate = vi.fn();
    const { getByTestId } = render(
      <PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker="AAPL" onResetToOpen={() => {}} minStepMinutes={1}
        selectedDate="2026-12-18" onChangeDate={onChangeDate} />
    );
    expect(getByTestId('replay-date').textContent).toBe('2026-12-18');
    fireEvent.click(getByTestId('next-day-btn'));
    expect(onChangeDate).toHaveBeenLastCalledWith('2026-12-21');
    fireEvent.click(getByTestId('prev-day-btn'));
    expect(onChangeDate).toHaveBeenLastCalledWith('2026-12-17');
  });
});
