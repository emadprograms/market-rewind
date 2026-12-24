/**
 * Perf invariant: the playback bar renders when the replay second changes, not on every frame.
 * Only the clock's milliseconds move at 60fps, and they are a component of their own.
 */
import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { PlaybackBar } from '../../src/components/PlaybackBar';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';
import { stepTradingDay } from '../../src/lib/timezones';

// The day buttons ask for the previous and next day once each per render of the bar.
vi.mock('../../src/lib/timezones', async (original) => {
  const actual = await original<typeof import('../../src/lib/timezones')>();
  return { ...actual, stepTradingDay: vi.fn(actual.stepTradingDay) };
});

it('60 frames within a second render the clock 60 times and the bar at most twice', () => {
  const start = isoToMs('2026-12-18 15:00:00.000');
  const tick = (time: string) => ({ time: `2026-12-18 ${time}`, symbol: 'NVDA', price: 180, volume: 1, session: 'REG' });
  usePlaybackStore.getState().reset();
  usePlaybackStore.getState().setBufferedTicks([tick('15:00:00.000'), tick('20:00:00.000')]);
  usePlaybackStore.getState().seekTickTime(start);
  render(<PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker="NVDA" onResetToOpen={() => {}} minStepMinutes={1}
    selectedDate="2026-12-18" onChangeDate={() => {}} />);
  vi.mocked(stepTradingDay).mockClear();

  for (let frame = 1; frame <= 60; frame++) {
    act(() => usePlaybackStore.getState().advanceSimulationTime(start + frame * 16));
  }
  expect(screen.getByTestId('playback-time-label')).toHaveTextContent('10:00:00.960 ET');
  expect(vi.mocked(stepTradingDay).mock.calls.length / 2).toBeLessThanOrEqual(2);

  act(() => usePlaybackStore.getState().advanceSimulationTime(start + 5000));
  expect(Number((screen.getByTestId('playback-time-slider') as HTMLInputElement).value)).toBe(start + 5000);
});
