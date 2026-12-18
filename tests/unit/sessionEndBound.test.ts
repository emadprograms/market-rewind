import { describe, it, expect, beforeEach } from 'vitest';
import { usePlaybackStore, isoToMs } from '../../src/store/usePlaybackStore';

/** ISSUES-2026-12-18 O7: stepping and seeking must agree on where the session ends. */
describe('session end is the same for step and seek', () => {
  const bars = [
    { time: '2026-09-25T15:58:00.000Z', open: 1, high: 1, low: 1, close: 1, volume: 1 },
    { time: '2026-09-25T15:59:00.000Z', open: 1, high: 1, low: 1, close: 1, volume: 1 },
  ];

  beforeEach(() => {
    const s = usePlaybackStore.getState();
    s.reset();
    s.setMasterData(bars as never);
    s.setStepMinutes(1);
    s.seekTickTime(isoToMs('2026-09-25T15:58:30.000Z'));
  });

  it('a step can reach the close of the last bar, where a seek ends', () => {
    usePlaybackStore.getState().stepForward(); // 15:59:00
    usePlaybackStore.getState().stepForward(); // the last bar's close
    expect(usePlaybackStore.getState().currentTime).toBe(isoToMs('2026-09-25T16:00:00.000Z'));

    usePlaybackStore.getState().seekTickTime(isoToMs('2026-09-25T16:30:00.000Z'));
    const seekEnd = usePlaybackStore.getState().currentTime;
    usePlaybackStore.getState().seekTickTime(isoToMs('2026-09-25T15:58:30.000Z'));
    for (let i = 0; i < 5; i++) usePlaybackStore.getState().stepForward();
    expect(usePlaybackStore.getState().currentTime).toBe(Math.min(seekEnd!, isoToMs('2026-09-25T16:00:00.000Z')));
  });
});
