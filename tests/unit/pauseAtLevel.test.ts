/** Pause at a level: the replay pauses when a chart's candle closes past one of your rays. */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLevelCloseAlert, levelCrossed, closeBefore } from '../../src/hooks/chart/useLevelCloseAlert';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import type { MarketTick } from '../../src/types';

const t = (iso: string, price: number): MarketTick => ({ time: iso, price, volume: 1, symbol: 'NVDA', session: 'REG' } as MarketTick);
// 10:00-10:03 ET on Dec 17 (UTC-5). The 1m closes are 129.8, 129.9, 130.4 (crosses 130), 130.5.
const ticks = [
  t('2026-12-17T15:00:30Z', 129.8),
  t('2026-12-17T15:01:30Z', 129.9),
  t('2026-12-17T15:02:30Z', 130.4),
  t('2026-12-17T15:03:30Z', 130.5),
];
const ms = (iso: string) => new Date(iso).getTime();

function playTo(iso: string) {
  act(() => { usePlaybackStore.setState({ currentTime: ms(iso) }); });
}

describe('helpers', () => {
  it('levelCrossed needs the close to be on the other side of the level', () => {
    expect(levelCrossed([{ price: 130, time: 1 as any }], 129.9, 130.4)?.direction).toBe('above');
    expect(levelCrossed([{ price: 130, time: 1 as any }], 130.4, 129.9)?.direction).toBe('below');
    expect(levelCrossed([{ price: 130, time: 1 as any }], 129.9, 130)).toBeNull(); // a touch is not a close past it
    expect(levelCrossed([{ price: 131, time: 1 as any }], 129.9, 130.4)).toBeNull();
  });
  it('closeBefore takes the last tick inside the candle', () => {
    expect(closeBefore(ms('2026-12-17T15:03:00Z'), ticks, undefined, ms('2026-12-17T15:02:00Z'))).toBe(130.4);
    expect(closeBefore(ms('2026-12-17T15:03:00Z'), [], [{ time: '2026-12-17 15:02:00', open: 1, high: 1, low: 1, close: 130.3, volume: 1 }], ms('2026-12-17T15:02:00Z'))).toBe(130.3);
  });
});

describe('useLevelCloseAlert', () => {
  beforeEach(() => {
    const s = usePlaybackStore.getState();
    s.reset();
    usePlaybackStore.setState({ ticksBySymbol: { NVDA: ticks }, isPaused: false, currentTime: ms('2026-12-17T15:00:10Z') });
  });

  const mount = (enabled = true, rays = [{ price: 130, time: 1 as any, label: 'OP' }]) =>
    renderHook(() => useLevelCloseAlert({ ticker: 'NVDA', timeframe: '1min', showEth: true, rays, enabled }));

  it('pauses on the candle that closes above the level, and names it', () => {
    const { result } = mount();
    playTo('2026-12-17T15:01:05Z'); // 10:00 candle closed at 129.8
    playTo('2026-12-17T15:02:05Z'); // 10:01 closed at 129.9
    expect(usePlaybackStore.getState().isPaused).toBe(false);
    playTo('2026-12-17T15:03:05Z'); // 10:02 closed at 130.4, past 130
    expect(usePlaybackStore.getState().isPaused).toBe(true);
    expect(result.current.hit).toMatchObject({ price: 130, label: 'OP', direction: 'above', close: 130.4 });
  });

  it('playing again clears the message', () => {
    const { result } = mount();
    playTo('2026-12-17T15:01:05Z');
    playTo('2026-12-17T15:02:05Z');
    playTo('2026-12-17T15:03:05Z');
    expect(result.current.hit).not.toBeNull();
    act(() => { usePlaybackStore.setState({ isPaused: false }); });
    expect(result.current.hit).toBeNull();
  });

  it('does nothing when turned off', () => {
    const { result } = mount(false);
    playTo('2026-12-17T15:01:05Z');
    playTo('2026-12-17T15:02:05Z');
    playTo('2026-12-17T15:03:05Z');
    expect(usePlaybackStore.getState().isPaused).toBe(false);
    expect(result.current.hit).toBeNull();
  });

  it('a seek across the level does not pause (only played candles count)', () => {
    mount();
    playTo('2026-12-17T15:01:05Z');
    act(() => {
      usePlaybackStore.setState((s) => ({ seekEpoch: s.seekEpoch + 1, currentTime: ms('2026-12-17T15:03:05Z') }));
    });
    expect(usePlaybackStore.getState().isPaused).toBe(false);
  });
});
