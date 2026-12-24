import { useEffect, useCallback, useRef } from 'react';
import { usePlaybackStore, mergeSortedTicks, ensureTickMs } from '../store/usePlaybackStore';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { streamingClient } from '../lib/streamingClient';
import { fetchSessionTicks } from '../lib/tickPaging';
import { SESSION_TAPE_START_ET } from '../lib/timezones';
import type { MarketTick, RawBar } from '../types';

/** Bars per non-session symbol: one session day of 1-minute bars is <= 1440. */
const CONSTITUENT_BAR_LIMIT = 1500;

/**
 * Merges per-symbol tick lists, each already time-sorted by the backend, into one sorted tape.
 * Pairwise merging is O(n log k); the old `flat().sort()` re-parsed both timestamps on every
 * comparison, millions of Date parses for a ~190k-tick session.
 */
export function mergeTickLists(lists: MarketTick[][]): MarketTick[] {
  let runs = lists.filter((l) => l.length > 0).map((l) => {
    for (const t of l) ensureTickMs(t);
    // Defensive: a list from a mock or an older backend may not be sorted.
    for (let i = 1; i < l.length; i++) {
      if ((l[i] as any)._ms < (l[i - 1] as any)._ms) {
        return l.slice().sort((a, b) => (a as any)._ms - (b as any)._ms);
      }
    }
    return l;
  });
  if (runs.length === 0) return [];
  while (runs.length > 1) {
    const next: MarketTick[][] = [];
    for (let i = 0; i < runs.length; i += 2) {
      next.push(i + 1 < runs.length ? mergeSortedTicks(runs[i], runs[i + 1]) : runs[i]);
    }
    runs = next;
  }
  return runs[0];
}

/**
 * The single session loader. On session start (or a ticker/date change) it anchors the playhead,
 * fetches the session ticker's 1-minute bars, every active symbol's same-day 1-minute bars and
 * every active symbol's tick tape in parallel, commits them together and seeks ONCE.
 *
 * This replaces two independent loaders (bars here, ticks in App) that each moved the playhead
 * on their own schedule; every seek forces a full chart rebuild, so a session start cost several.
 */
export function useMarketSimulator(
  isSessionStarted: boolean,
  sessionTicker: string,
  selectedDate: string,
  entryTime: string,
  getUtcTimeFromEt: (date: string, time: string) => string
) {
  const seekTickTime = usePlaybackStore((state) => state.seekTickTime);
  const setPaused = usePlaybackStore((state) => state.setPaused);
  const sessionGenRef = useRef(0);
  // Refs to avoid stale closure in reset flow (date picked then Initialize before re-render)
  const selectedDateRef = useRef(selectedDate);
  const entryTimeRef = useRef(entryTime);
  selectedDateRef.current = selectedDate;
  entryTimeRef.current = entryTime;

  const loadSession = useCallback(async () => {
    if (!sessionTicker) return;
    const curDate = selectedDateRef.current;
    const curEntry = entryTimeRef.current || '09:10';
    const currentGen = ++sessionGenRef.current;
    const store = usePlaybackStore.getState();

    // Anchor the playhead synchronously, before anything is awaited.
    const targetTimeStr = getUtcTimeFromEt(curDate, curEntry);
    const targetMs = new Date(targetTimeStr.replace(' ', 'T') + 'Z').getTime();
    store.setPaused(true);
    store.seekTickTime(targetMs);
    store.setIsLoadingTicks(true);

    const queryStartEt = curEntry < SESSION_TAPE_START_ET ? curEntry : SESSION_TAPE_START_ET;
    const tickStart = getUtcTimeFromEt(curDate, queryStartEt);
    const dayEnd = `${curDate} 23:59:59`;

    // Every symbol a chart, group or the session shows.
    const ws = useWorkspaceStore.getState();
    const sessionSym = sessionTicker.toUpperCase();
    const activeSymbols = Array.from(new Set([
      sessionTicker,
      ...Object.values(ws.tickers || {}),
      ...Object.values(ws.groupTickers || {}),
    ].filter(Boolean).map((s) => String(s).toUpperCase())));

    try {
      const [sessionBars, otherBars, tickResults] = await Promise.all([
        streamingClient
          .getCandles(sessionTicker, { timeframe: '1min', endTime: dayEnd, limit: 5000 })
          .catch(() => [] as RawBar[]),
        Promise.all(
          activeSymbols
            .filter((sym) => sym !== sessionSym)
            .map((sym) =>
              streamingClient
                .getCandles(sym, {
                  timeframe: '1min',
                  startTime: `${curDate} 00:00:00`,
                  endTime: dayEnd,
                  limit: CONSTITUENT_BAR_LIMIT,
                })
                .then((bars) => [sym, bars || []] as const)
                .catch(() => [sym, [] as RawBar[]] as const)
            )
        ),
        Promise.all(
          activeSymbols.map((sym) =>
            fetchSessionTicks(sym, { startTime: tickStart, endTime: dayEnd })
              .then((ticks) => ({ sym, ticks: ticks || [], failed: false }))
              .catch((e) => {
                console.warn(`[session] tick tape for ${sym} failed to load:`, e);
                return { sym, ticks: [] as MarketTick[], failed: true };
              })
          )
        ),
      ]);

      // REV-FORM-03: a newer load (ticker/date change, re-initialize) owns the store now.
      if (currentGen !== sessionGenRef.current) return;

      const barsBySymbol: Record<string, RawBar[]> = { [sessionSym]: sessionBars || [] };
      for (const [sym, bars] of otherBars) barsBySymbol[sym] = bars as RawBar[];

      const s = usePlaybackStore.getState();
      s.setMasterData(sessionBars || []);
      s.setBarsBySymbol(barsBySymbol);
      s.setBufferedTicks(mergeTickLists(tickResults.map((r) => r.ticks)));
      s.setTickLoadErrors(tickResults.filter((r) => r.failed).map((r) => r.sym));
      // The one seek: masterData and the tape are both in place.
      s.setPaused(true);
      s.seekTickTime(targetMs);
    } finally {
      if (currentGen === sessionGenRef.current) {
        usePlaybackStore.getState().setIsLoadingTicks(false);
      }
    }
  }, [sessionTicker, selectedDate, entryTime, getUtcTimeFromEt]);

  useEffect(() => {
    if (isSessionStarted) {
      loadSession();
    }
  }, [isSessionStarted, loadSession]);

  const handleResetToOpen = useCallback(() => {
    const curDate = selectedDateRef.current;
    const curEntry = entryTimeRef.current;
    const targetTimeStr = getUtcTimeFromEt(curDate, curEntry);
    const targetMs = new Date(targetTimeStr.replace(' ', 'T') + 'Z').getTime();
    // Pause BEFORE moving the playhead: a seek while playing lets the per-frame chart
    // subscriber paint one frame from the stale (future) tick before the snapshot rebuild.
    setPaused(true);
    seekTickTime(targetMs);
  }, [getUtcTimeFromEt, seekTickTime, setPaused]);

  return { handleResetToOpen };
}
