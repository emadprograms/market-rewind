/** Previous / next trading day: weekends and NYSE holidays are skipped. */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { stepTradingDay, isNyseTradingDay } from '../../src/lib/timezones';
import { PlaybackBar } from '../../src/components/PlaybackBar';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';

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

describe('a day without data', () => {
  const show = (barTime: string) => {
    usePlaybackStore.getState().reset();
    usePlaybackStore.setState({
      currentTime: Date.parse('2026-12-24T14:10:00Z'),
      masterData: [{ time: barTime, open: 1, high: 1, low: 1, close: 1, volume: 1 }],
    });
    return render(<PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker="NVDA" onResetToOpen={() => {}} minStepMinutes={1} />);
  };
  it('says so when the only bars are from the evening before (New York time)', () => {
    const { queryByText } = show('2026-12-24 00:59:00'); // 19:59 ET on Dec 23
    expect(queryByText('Market Closed / No Data')).not.toBeNull();
  });
  it('does not when the day has bars of its own', () => {
    const { queryByText } = show('2026-12-24 14:05:00');
    expect(queryByText('Market Closed / No Data')).toBeNull();
  });
});

it('the slider starts at 08:30 even when the tape leads with a much earlier tick', () => {
  usePlaybackStore.getState().reset();
  const tick = (time: string) => ({ time, price: 1, volume: 1, symbol: 'NVDA', session: 'PRE' });
  usePlaybackStore.getState().setBufferedTicks([tick('2026-12-23 09:05:00'), tick('2026-12-23 13:31:00'), tick('2026-12-23 14:10:00')] as any);
  usePlaybackStore.getState().seekTickTime(Date.parse('2026-12-23T14:10:00Z'));
  const { getByTestId } = render(<PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker="NVDA" onResetToOpen={() => {}} minStepMinutes={1} />);
  expect(Number((getByTestId('playback-time-slider') as HTMLInputElement).min)).toBe(Date.parse('2026-12-23T13:30:00Z'));
});
