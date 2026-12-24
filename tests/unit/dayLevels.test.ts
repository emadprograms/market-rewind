/** Yesterday's high, low, close and today's open lines (useDayLevels). */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useDayLevels, previousDailyBar, openingBar } from '../../src/hooks/chart/useDayLevels';
import { streamingClient } from '../../src/lib/streamingClient';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';
import type { RawBar } from '../../src/types';

const daily: RawBar[] = [
  { time: '2026-12-15 12:00:00', open: 120, high: 121, low: 119, close: 120.5, volume: 1 },
  { time: '2026-12-16 12:00:00', open: 121, high: 123.5, low: 120.5, close: 122.92, volume: 1 },
];
// Dec 17 (EST, UTC-5): 09:29 and 09:30 ET.
const minutes: RawBar[] = [
  { time: '2026-12-17 14:29:00', open: 129.5, high: 129.9, low: 129.4, close: 129.8, volume: 1 },
  { time: '2026-12-17 14:30:00', open: 130.1, high: 130.6, low: 130.0, close: 130.4, volume: 1 },
];

describe('helpers', () => {
  it('previousDailyBar takes the last day before the replayed date', () => {
    expect(previousDailyBar([...daily, { ...daily[1], time: '2026-12-17 12:00:00' }], '2026-12-17')?.close).toBe(122.92);
    expect(previousDailyBar([], '2026-12-17')).toBeNull();
  });
  it('openingBar is the 09:30 ET bar', () => {
    expect(openingBar(minutes, '2026-12-17')?.open).toBe(130.1);
    expect(openingBar(minutes.slice(0, 1), '2026-12-17')).toBeNull();
  });
});

describe('useDayLevels', () => {
  let series: any;
  beforeEach(() => {
    vi.restoreAllMocks();
    series = { createPriceLine: vi.fn((o: any) => ({ options: () => o })), removePriceLine: vi.fn() };
    vi.spyOn(streamingClient, 'getCandles').mockResolvedValue(daily as any);
    const s = usePlaybackStore.getState();
    s.reset();
    s.setBarsBySymbol({ NVDA: minutes });
    useWorkspaceStore.setState({ showYesterdayLevels: true });
  });

  const titles = () => series.createPriceLine.mock.calls.map((c: any[]) => `${c[0].title} ${c[0].price}`);

  it('draws yesterday\'s high, low and close, and asks only for days before the replayed date', async () => {
    usePlaybackStore.setState({ currentTime: new Date('2026-12-17T14:10:00Z').getTime() });
    renderHook(() => useDayLevels({ priceSeriesRef: { current: series }, isHydrated: true, ticker: 'NVDA', selectedDate: '2026-12-17' }));
    await waitFor(() => expect(titles()).toEqual(['Y High 123.5', 'Y Low 120.5', 'Y Close 122.92']));
    expect(streamingClient.getCandles).toHaveBeenCalledWith('NVDA', expect.objectContaining({ timeframe: '1D', endTime: '2026-12-17 00:00:00' }));
    // Bounded to two weeks, latest days first: an unbounded request reads the stock's whole history.
    expect(streamingClient.getCandles).toHaveBeenCalledWith('NVDA', expect.objectContaining({ startTime: '2026-12-03 00:00:00', direction: 'desc' }));
  });

  it('shows today\'s open only once the playhead reaches 09:30', async () => {
    usePlaybackStore.setState({ currentTime: new Date('2026-12-17T14:10:00Z').getTime() });
    renderHook(() => useDayLevels({ priceSeriesRef: { current: series }, isHydrated: true, ticker: 'NVDA', selectedDate: '2026-12-17' }));
    await waitFor(() => expect(titles().length).toBe(3));
    expect(titles().some((t: string) => t.startsWith('Open'))).toBe(false);

    act(() => { usePlaybackStore.setState({ currentTime: new Date('2026-12-17T14:31:00Z').getTime() }); });
    await waitFor(() => expect(titles()).toContain('Open 130.1'));

    // Rewinding before 09:30 takes the open away again.
    series.createPriceLine.mockClear();
    act(() => { usePlaybackStore.setState({ currentTime: new Date('2026-12-17T14:20:00Z').getTime() }); });
    await waitFor(() => expect(titles()).toEqual(['Y High 123.5', 'Y Low 120.5', 'Y Close 122.92']));
  });

  it('takes the open from the ticks for a stock without 1-minute bars (picked on a chart later)', async () => {
    const tick = (t: string, price: number) => ({ time: `2026-12-17 ${t}`, price, volume: 1, symbol: 'TSLA' }) as any;
    usePlaybackStore.setState({
      ticksBySymbol: { TSLA: [tick('14:29:59.900', 390), tick('14:30:00.250', 401.5), tick('14:30:01', 402)] },
      currentTime: new Date('2026-12-17T14:31:00Z').getTime(),
    });
    renderHook(() => useDayLevels({ priceSeriesRef: { current: series }, isHydrated: true, ticker: 'TSLA', selectedDate: '2026-12-17' }));
    await waitFor(() => expect(titles()).toContain('Open 401.5'));
  });

  it('switching yesterday\'s levels off takes those three away and leaves today\'s open', async () => {
    usePlaybackStore.setState({ currentTime: new Date('2026-12-17T14:31:00Z').getTime() });
    renderHook(() => useDayLevels({ priceSeriesRef: { current: series }, isHydrated: true, ticker: 'NVDA', selectedDate: '2026-12-17' }));
    await waitFor(() => expect(titles()).toContain('Y Close 122.92'));

    series.createPriceLine.mockClear();
    act(() => { useWorkspaceStore.getState().setShowYesterdayLevels(false); });
    expect(titles()).toEqual(['Open 130.1']);

    series.createPriceLine.mockClear();
    act(() => { useWorkspaceStore.getState().setShowYesterdayLevels(true); });
    expect(titles()).toEqual(['Y High 123.5', 'Y Low 120.5', 'Y Close 122.92', 'Open 130.1']);
  });

  it('draws nothing until the chart is ready, and removes its lines when unmounted', async () => {
    const { rerender, unmount } = renderHook(
      ({ ready }) => useDayLevels({ priceSeriesRef: { current: series }, isHydrated: ready, ticker: 'NVDA', selectedDate: '2026-12-17' }),
      { initialProps: { ready: false } }
    );
    await act(async () => { await Promise.resolve(); });
    expect(series.createPriceLine).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(series.createPriceLine).toHaveBeenCalledTimes(3));
    unmount();
    expect(series.removePriceLine).toHaveBeenCalledTimes(3);
  });
});
