/** The replay clock is where you type a time: there is no separate box for it. */
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PlaybackBar, parseClock } from '../../src/components/PlaybackBar';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';

const load = (symbol: string) => {
  const tick = (time: string) => ({ time: `2026-12-18 ${time}`, symbol, price: 180, volume: 1, session: 'REG' });
  usePlaybackStore.getState().reset();
  usePlaybackStore.getState().setBufferedTicks([tick('13:30:00.000'), tick('21:00:00.000')]);
  usePlaybackStore.getState().seekTickTime(isoToMs('2026-12-18 15:12:04.318'));
  render(<PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker={symbol} onResetToOpen={() => {}} minStepMinutes={1} />);
};
const now = () => usePlaybackStore.getState().currentTime;
const edit = (text?: string) => {
  fireEvent.click(screen.getByTestId('replay-clock'));
  const input = screen.getByTestId('time-jump-input') as HTMLInputElement;
  if (text !== undefined) fireEvent.change(input, { target: { value: text } });
  return input;
};
const enter = (input: HTMLElement) => fireEvent.submit(input.closest('form')!);

describe('parseClock', () => {
  it('reads a time with or without colons and seconds', () => {
    expect(parseClock(' 9:35 ')).toEqual(['09', '35', '00']);
    expect(parseClock('09:35:20')).toEqual(['09', '35', '20']);
    expect(parseClock('0935')).toEqual(['09', '35', '00']);
    expect(parseClock('935')).toEqual(['09', '35', '00']);
    expect(parseClock('93520')).toEqual(['09', '35', '20']);
    expect(parseClock('145959')).toEqual(['14', '59', '59']);
  });
  it('refuses what is not a time of day', () => {
    for (const text of ['', '9', '24:00', '09:60', '09:30:60', 'open', '9:3x', '1234567']) expect(parseClock(text)).toBeNull();
  });
});

describe('the clock', () => {
  beforeEach(() => load('NVDA'));

  it('opens with the time it shows, selected, and has no other box or text', () => {
    expect(screen.queryByTestId('time-jump-input')).toBeNull();
    const input = edit();
    expect(input.value).toBe('10:12:04');
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 8]);
  });

  it('moves the replay on Enter, and becomes the clock again', () => {
    enter(edit('9:35'));
    expect(now()).toBe(isoToMs('2026-12-18 14:35:00'));
    expect(screen.getByTestId('replay-clock')).toHaveTextContent('09:35:00.000 ET');
  });

  it('moves the replay when you tap elsewhere, but not on Escape', () => {
    fireEvent.blur(edit('0945'));
    expect(now()).toBe(isoToMs('2026-12-18 14:45:00'));
    fireEvent.keyDown(edit('11:00'), { key: 'Escape' });
    expect(now()).toBe(isoToMs('2026-12-18 14:45:00'));
    expect(screen.getByTestId('replay-clock')).toBeInTheDocument();
  });

  it('does not pull a playing replay back when the time was left as it was', () => {
    const input = edit();
    act(() => usePlaybackStore.getState().advanceSimulationTime(isoToMs('2026-12-18 15:12:09')));
    fireEvent.blur(input);
    expect(now()).toBe(isoToMs('2026-12-18 15:12:09'));
  });

  it('stays open on Enter when the text is not a time', () => {
    const input = edit('25:00');
    enter(input);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(now()).toBe(isoToMs('2026-12-18 15:12:04.318'));
  });
});

it('reads the time in the zone the clock shows', () => {
  load('BTCUSD');
  expect(screen.getByTestId('replay-clock')).toHaveTextContent('15:12:04.318 UTC');
  enter(edit('15:20'));
  expect(now()).toBe(isoToMs('2026-12-18 15:20:00'));
});
