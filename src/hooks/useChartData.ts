import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type { IChartApi, ISeriesApi, LogicalRange, CandlestickData } from 'lightweight-charts';
import type { ChartBar, GroupColor, RawBar, Timeframe, HistoryPrependState } from '../types';
import { TF_SECONDS } from '../types';
import { resampleData } from '../lib/resampling';
import { streamingClient } from '../lib/streamingClient';
import { fetchSessionTicks } from '../lib/tickPaging';
import { applyTickToCandles, getBucketTimestamp } from '../lib/candleSynthesizer';
import { buildCandleFromTickSlice } from '../lib/tickSynthesizer';
import { usePlaybackStore, isoToMs } from '../store/usePlaybackStore';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { SESSION_TAPE_START_ET, getEtUtcOffsetHours, getUtcTimeFromEt, isRthBar, isRthTick, rthCloseMinutesEt } from '../lib/timezones';
import type { MarketTick } from '../types';

const EMPTY_TICKS: MarketTick[] = [];
const inFlightTickFetches = new Set<string>();
/**
 * Bars per load (O4). lightweight-charts v4 rebuilds every loaded bar on each write, so fewer bars
 * means cheaper playback. The first load still covers the whole selected day (04:00-20:00 ET is 960
 * one-minute bars) plus some context, so a 1m chart still shows bars before the open.
 */
const MAX_INITIAL_CANDLES = 1500;
const MIN_INITIAL_CANDLES = 500;
const CONTEXT_CANDLES = 300;
const HISTORY_CHUNK_CANDLES = 1000;
/** Tries for a chart's first load before it says the data could not be loaded. */
const LOAD_ATTEMPTS = 2;
export function initialCandleLimit(timeframe: Timeframe): number {
  const seconds = TF_SECONDS[timeframe] ?? 60;
  const barsPerExtendedDay = Math.ceil((16 * 3600) / seconds);
  return Math.min(MAX_INITIAL_CANDLES, Math.max(MIN_INITIAL_CANDLES, barsPerExtendedDay + CONTEXT_CANDLES));
}

interface UseChartDataParams {
  initialTicker: string;
  initialTf: Timeframe;
  initialEth: boolean;
  selectedDate: string;
  isReplayMode: boolean;
  groupColor: GroupColor;
  groupTicker?: string;
  tickers: string[];
  chartRef: React.MutableRefObject<IChartApi | null>;
  priceSeriesRef: React.MutableRefObject<ISeriesApi<'Candlestick'> | null>;
  onTimeframeChange?: (id: number, tf: Timeframe) => void;
  onTickerChange?: (ticker: string) => void;
  id: number;
}

export function useChartData({
  initialTicker,
  initialTf,
  initialEth,
  selectedDate,
  isReplayMode,
  groupColor,
  groupTicker,
  tickers,
  chartRef,
  priceSeriesRef,
  onTimeframeChange,
  id,
}: UseChartDataParams) {
  const chartId = id.toString();
  
  // Derive ticker atomically from Workspace Store
  const ticker = useWorkspaceStore((state) => {
    const group = state.groups[chartId] || 'none';
    if (group !== 'none' && state.groupTickers[group]) {
      return state.groupTickers[group];
    }
    return state.tickers[chartId] || initialTicker;
  });

  const setTicker = (newTicker: string) => {
    useWorkspaceStore.getState().setTicker(chartId, newTicker);
  };

  const [localMasterData, setLocalMasterData] = useState<RawBar[]>([]);
  const [timeframe, setTimeframeLocal] = useState<Timeframe>(initialTf || '1D');
  const setStoreTimeframe = useWorkspaceStore((state) => state.setTimeframe);
  const setTimeframe = (tf: Timeframe) => {
    setTimeframeLocal(tf);
    setStoreTimeframe(chartId, tf);
  };
  const [showEth, setShowEth] = useState<boolean>(initialEth || false);

  // PERF-01: Decouple high-frequency playback store state from React re-renders.
  // During active playback (isPaused === false), ticks update the canvas directly in useChartLifecycle.
  // React state (globalTime, latestTick, symbolTicks) only updates when PAUSED (seeking, stepping, initial load)
  // or on playback pause transitions to commit the final state.
  const [globalTime, setGlobalTime] = useState<number | null>(() => usePlaybackStore.getState().currentTime);
  const [latestTick, setLatestTick] = useState<MarketTick | null>(() => {
    const s = usePlaybackStore.getState();
    const sym = ticker.toUpperCase();
    return s.latestTickBySymbol?.[sym] || (s.currentTick?.symbol?.toUpperCase() === sym ? s.currentTick : null);
  });
  const [symbolTicks, setSymbolTicks] = useState<MarketTick[]>(() => {
    return usePlaybackStore.getState().ticksBySymbol?.[ticker.toUpperCase()] || EMPTY_TICKS;
  });
  const masterData = usePlaybackStore((state) => state.masterData);
  // This chart's own 1-minute bars for the session date (any ticker, not only the session's).
  const symbolBars = usePlaybackStore((state) => state.barsBySymbol[ticker.toUpperCase()]);
  const isLoadingTicks = usePlaybackStore((state) => state.isLoadingTicks);
  // RESET-STALE-01: the seek counter is part of the snapshot's identity. During playback the
  // canvas is painted directly and React state is deliberately not updated per frame, so a seek
  // back to the time React last saw (Reset to Start right after pressing Play) set identical
  // globalTime/latestTick values, React bailed out, chartData never changed, and the played
  // candles stayed on screen until a step into the next minute changed globalTime.
  const [seekEpoch, setSeekEpoch] = useState<number>(() => usePlaybackStore.getState().seekEpoch);

  useEffect(() => {
    const sym = ticker.toUpperCase();
    const updateStaticState = (s: any) => {
      setGlobalTime(s.currentTime);
      setLatestTick(
        s.latestTickBySymbol?.[sym] || 
        (s.currentTick?.symbol?.toUpperCase() === sym ? s.currentTick : null)
      );
      setSymbolTicks(s.ticksBySymbol?.[sym] || EMPTY_TICKS);
      setSeekEpoch(s.seekEpoch);
    };

    updateStaticState(usePlaybackStore.getState());

    let prevTicks = usePlaybackStore.getState().ticksBySymbol?.[sym];
    let prevSeekEpoch = usePlaybackStore.getState().seekEpoch;
    const unsub = usePlaybackStore.subscribe((state) => {
      const currentTicks = state.ticksBySymbol?.[sym];
      const ticksChanged = currentTicks !== prevTicks;
      if (ticksChanged) {
        prevTicks = currentTicks;
      }
      // SEEK-REBUILD-01: an explicit playhead move (seek / step / scrub / time jump) is a
      // temporal discontinuity, not a frame of playback. It must refresh React state even
      // while playing, so the candle snapshot below is recomputed and the chart is rebuilt
      // in bulk. Without this the only path that can move the chart during a
      // seek-while-playing is the per-tick catch-up in useChartLifecycle subscriber 6, which
      // is O(elapsed ticks) primitive writes -- and on a rewind it drops every tick, leaving
      // future candles on screen.
      const seekChanged = state.seekEpoch !== prevSeekEpoch;
      if (seekChanged) {
        prevSeekEpoch = state.seekEpoch;
      }
      if (state.isPaused || ticksChanged || seekChanged) {
        updateStaticState(state);
      }
    });

    return unsub;
  }, [ticker]);

  const defaultCutoff = useMemo(() => {
    if (!selectedDate) return 0;
    const targetStr = getUtcTimeFromEt(selectedDate, '09:30');
    return new Date(targetStr.replace(' ', 'T') + 'Z').getTime();
  }, [selectedDate]);

  const effectiveCutoff = (() => {
    if (isReplayMode && globalTime) return globalTime;
    if (globalTime) return globalTime;
    // When no globalTime is set yet, use Infinity to show ALL loaded data
    // rather than defaultCutoff which clips to 09:30 and can cause single-candle display
    if (!isReplayMode) return Infinity;
    return defaultCutoff;
  })();

  // Dynamic Ticker Playback Synchronization (SYNC-04)
  // Covers a ticker switched to mid-session. While the session loader is running it owns the
  // load: fetching here too used to race it, and a late response merged a second copy of the
  // same tape (doubled volume) after the loader had committed.
  useEffect(() => {
    if (!isReplayMode || !selectedDate || !ticker || isLoadingTicks) return;
    const sym = ticker.toUpperCase();
    const existingTicks = usePlaybackStore.getState().ticksBySymbol?.[sym];
    // Same-day 1-minute bars are only needed as 1D constituents, and only for a ticker other
    // than the session's (masterData already holds the session ticker's).
    const st0 = usePlaybackStore.getState();
    const isSessionTicker = st0.masterData?.[0]?.symbol?.toUpperCase() === sym;
    const hasBars = timeframe !== '1D' || isSessionTicker || Boolean(st0.barsBySymbol?.[sym]);
    if (existingTicks && existingTicks.length > 0 && hasBars) return;
    if (inFlightTickFetches.has(sym)) return;

    inFlightTickFetches.add(sym);
    let cancelled = false;
    const abortCtrl = new AbortController();

    async function loadTicksForNewSymbol() {
      try {
        const startTime = getUtcTimeFromEt(selectedDate, SESSION_TAPE_START_ET);
        const endTime = `${selectedDate} 23:59:59`;
        const needTicks = !(existingTicks && existingTicks.length > 0);
        const [newTicks, bars] = await Promise.all([
          needTicks
            ? fetchSessionTicks(sym, { startTime, endTime, signal: abortCtrl.signal }).catch(() => [] as MarketTick[])
            : Promise.resolve([] as MarketTick[]),
          hasBars
            ? Promise.resolve(null)
            : streamingClient.getCandles(sym, {
                timeframe: '1min',
                startTime: `${selectedDate} 00:00:00`,
                endTime,
                limit: 1500,
                signal: abortCtrl.signal,
              }).catch(() => null),
        ]);
        if (cancelled) return;
        const store = usePlaybackStore.getState();
        if (bars && !store.barsBySymbol?.[sym]) {
          store.addSymbolBars(sym, bars);
        }
        // Re-check: another loader may have committed this symbol's tape meanwhile.
        const nowTicks = store.ticksBySymbol?.[sym];
        if (newTicks && newTicks.length > 0 && !(nowTicks && nowTicks.length > 0)) {
          store.addSymbolTicks(sym, newTicks);
        }
      } catch {
        // Symbol ticks not available
      } finally {
        inFlightTickFetches.delete(sym);
      }
    }
    loadTicksForNewSymbol();
    return () => {
      cancelled = true;
      abortCtrl.abort();
      inFlightTickFetches.delete(sym);
    };
  }, [ticker, isReplayMode, selectedDate, isLoadingTicks, timeframe]);

  const localMasterDataRef = useRef(localMasterData);
  useEffect(() => {
    localMasterDataRef.current = localMasterData;
  }, [localMasterData]);

  // Pre-cache bar timestamps (once per localMasterData change, NOT per frame)
  const barTimestampsMs = useMemo(() => {
    if (!localMasterData || localMasterData.length === 0) return [];
    return localMasterData.map(d =>
      new Date(d.time.replace(' ', 'T') + (d.time.includes('Z') ? '' : 'Z')).getTime()
    );
  }, [localMasterData]);

  // Pre-cache tick timestamps (once per symbolTicks change, NOT per frame)
  const tickTimestampsMs = useMemo(() => {
    if (!symbolTicks || symbolTicks.length === 0) return [];
    return symbolTicks.map(t => isoToMs(t.time));
  }, [symbolTicks]);

  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  // Read by the scroll listener, which outlives the render that attached it. It used to close over
  // the state itself: attached mid-load (every session start on another ticker), it saw "loading"
  // forever and scrolling back never fetched older bars.
  const isLoadingHistoryRef = useRef(false);
  isLoadingHistoryRef.current = isLoadingHistory;
  // True when the chart's bars could not be fetched (timeout or backend error), as opposed to a
  // date with no data. `retryLoad` asks again.
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const retryLoad = useCallback(() => setReloadKey((k) => k + 1), []);
  const earliestLoadedDateRef = useRef<string | null>(null);
  const lastFetchedEndTimeRef = useRef<string | null>(null);
  const hasMoreHistoryRef = useRef(true);
  const pendingHistoryPrependRef = useRef<HistoryPrependState | null>(null);

  const dataTimeframeRef = useRef(timeframe);
  const loadedTickerRef = useRef<string>(ticker);
  const isFirstRender = useRef(true);

  // Report timeframe to parent
  useEffect(() => {
    if (onTimeframeChange) onTimeframeChange(id, timeframe);
  }, [timeframe, id, onTimeframeChange]);

  useEffect(() => {
    let cancelled = false;
    const abortCtrl = new AbortController();

    async function load() {

      // LIVE-CONTEXT-01: Treat symbol, date, and timeframe changes as explicit render-context changes
      // Clear data immediately so we don't render old history on a new symbol while pending
      if (loadedTickerRef.current !== ticker || dataTimeframeRef.current !== timeframe) {
        setLocalMasterData([]);
        localMasterDataRef.current = [];
        loadedTickerRef.current = ticker;
        dataTimeframeRef.current = timeframe;
      }

      setIsLoadingHistory(true);
      setLoadFailed(false);
      let failed = false;
      lastFetchedEndTimeRef.current = null;
      hasMoreHistoryRef.current = true;
      
      let data: RawBar[] = [];
      const endBoundary = selectedDate ? `${selectedDate} 23:59:59` : undefined;
      // A busy backend can push one request past its timeout; that must not leave the chart blank.
      for (let attempt = 1; attempt <= LOAD_ATTEMPTS; attempt++) {
        try {
          data = await streamingClient.getCandles(ticker, {
            timeframe,
            endTime: endBoundary,
            limit: initialCandleLimit(timeframe),
            signal: abortCtrl.signal,
            throwOnError: true,
          });
          failed = false;
          break;
        } catch (err: any) {
          if (cancelled || abortCtrl.signal.aborted) return;
          failed = true;
          console.warn(`[useChartData ${id}] getCandles ERROR (attempt ${attempt} of ${LOAD_ATTEMPTS}):`, err);
        }
      }

      if (cancelled || abortCtrl.signal.aborted) {
        return;
      }

      

      if (data && data.length === 1 && timeframe !== '1D') {
        // Preserve selectedDate boundary on retry - previously this retried with open
        // end boundary (no selectedDate), which ignored the chosen date and loaded all
        // history till end. Keep the same endBoundary and limit.
        console.warn(`[useChartData ${id}] Suspicious single bar received for ${ticker} (${timeframe}) date=${selectedDate}. Retrying with same bounded window...`);
        try {
          const retryData = await streamingClient.getCandles(ticker, {
            timeframe,
            endTime: endBoundary,
            limit: initialCandleLimit(timeframe),
            signal: abortCtrl.signal,
          });
          if (!cancelled && !abortCtrl.signal.aborted && retryData && retryData.length > 1) {
            data = retryData;
          }
        } catch (retryErr: any) {
          if (retryErr?.name !== 'AbortError') {
            console.warn(`[useChartData ${id}] Retry failed:`, retryErr);
          }
        }
      }

      if (data && data.length > 0) {
        earliestLoadedDateRef.current = data[0].time;
      }
      dataTimeframeRef.current = timeframe;
      const tickerChanged = loadedTickerRef.current !== ticker;
      loadedTickerRef.current = ticker;
      setLocalMasterData((prev: RawBar[]) => {
        if (!tickerChanged && prev === data) return prev;
        if (
          !tickerChanged &&
          prev.length === data?.length &&
          prev[prev.length - 1]?.time === data[data.length - 1]?.time &&
          prev[0]?.time === data[0]?.time &&
          prev[0]?.open === data[0]?.open &&
          prev[prev.length - 1]?.close === data[data.length - 1]?.close
        ) {
          return prev;
        }
        return (data || []) as RawBar[];
      });
      setLoadFailed(failed);
      setIsLoadingHistory(false);
    }
    load();
    return () => { 
      cancelled = true; 
      abortCtrl.abort();
    };
  }, [ticker, selectedDate, timeframe, id, reloadKey]);

  // Infinite Scroll Listener
  useEffect(() => {
    let isSubscribed = false;
    let timeScale: any = null;

    const onVisibleLogicalRangeChanged = async (newLogicalRange: LogicalRange | null) => {
      if (!newLogicalRange) return;
      
      const currentEarliest = earliestLoadedDateRef.current;
      // When scrolled near the left edge of loaded bars, fetch previous chunk
      if (
        localMasterDataRef.current.length >= 100 &&
        newLogicalRange.from < 25 &&
        !isLoadingHistoryRef.current &&
        currentEarliest &&
        hasMoreHistoryRef.current &&
        lastFetchedEndTimeRef.current !== currentEarliest
      ) {
        lastFetchedEndTimeRef.current = currentEarliest;
        setIsLoadingHistory(true);
        try {
          const reqTicker = ticker;
          const reqTf = timeframe;
          const oldLogicalRange = timeScale ? timeScale.getVisibleLogicalRange() : null;
          const currentChartBars = priceSeriesRef.current ? (priceSeriesRef.current.data() as CandlestickData[]) : [];
          
          const chunk = await streamingClient.getCandles(reqTicker, {
            timeframe: reqTf,
            endTime: currentEarliest,
            limit: HISTORY_CHUNK_CANDLES,
            throwOnError: true,
          });

          // LIVE-CONTEXT-02: Discard obsolete response if context changed while in flight
          if (
            loadedTickerRef.current !== reqTicker ||
            dataTimeframeRef.current !== reqTf
          ) {
            return;
          }
          
          if (chunk && chunk.length > 0) {
            // LIVE-ORDER-01: Enforce strict timestamp ordering and deduplication at history merge boundary
            const toMs = (t: string | number) => {
              if (typeof t === 'number') return t < 1e11 ? t * 1000 : t;
              const str = String(t);
              return new Date(str.replace(' ', 'T') + (str.includes('Z') ? '' : 'Z')).getTime();
            };

            const map = new Map<number, RawBar>();
            for (const b of chunk) {
              const msVal = toMs(b.time);
              if (!isNaN(msVal)) map.set(msVal, b);
            }
            for (const b of localMasterDataRef.current) {
              const msVal = toMs(b.time);
              if (!isNaN(msVal)) map.set(msVal, b);
            }

            const sortedTimes = Array.from(map.keys()).sort((a, b) => a - b);
            const newData = sortedTimes.map(t => map.get(t)!);

            if (newData.length > localMasterDataRef.current.length) {
              earliestLoadedDateRef.current = newData[0].time;
              localMasterDataRef.current = newData;
              
              pendingHistoryPrependRef.current = {
                oldFirstTime: currentChartBars.length > 0 ? (currentChartBars[0].time as number) : null,
                oldLogicalRange: oldLogicalRange
              };
              
              setLocalMasterData(newData);
            } else {
              hasMoreHistoryRef.current = false;
            }
          } else {
            hasMoreHistoryRef.current = false;
          }
        } catch (err) {
          // Failed is not "no older bars": let the next scroll ask again.
          console.warn(`[useChartData ${id}] older bars for ${ticker} failed to load:`, err);
          if (lastFetchedEndTimeRef.current === currentEarliest) lastFetchedEndTimeRef.current = null;
        } finally {
          setIsLoadingHistory(false);
        }
      }
    };

    const attachListener = () => {
      if (!chartRef.current || isSubscribed) return false;
      timeScale = chartRef.current.timeScale();
      timeScale.subscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChanged);
      isSubscribed = true;
      return true;
    };

    if (!attachListener()) {
      const interval = setInterval(() => {
        if (attachListener()) {
          clearInterval(interval);
        }
      }, 50);
      const timer = setTimeout(() => clearInterval(interval), 3000);
      return () => {
        clearInterval(interval);
        clearTimeout(timer);
        if (isSubscribed && timeScale) {
          timeScale.unsubscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChanged);
        }
      };
    }

    return () => {
      if (isSubscribed && timeScale) {
        timeScale.unsubscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChanged);
      }
    };
  }, [ticker, timeframe, chartRef, priceSeriesRef]);

  // Filter data based on playback time first (strict temporal isolation)
  const filteredData = useMemo(() => {
    if (!localMasterData || localMasterData.length === 0) return [];
    if (localMasterData[0]?.symbol && localMasterData[0].symbol.toUpperCase() !== ticker.toUpperCase()) {
      return [];
    }
    
    let filtered: RawBar[];
    if (timeframe === '1D') {
      // 1D chart strictly uses RTH hours, never ETH / full 24h day
      filtered = localMasterData.filter((d) => isRthBar(d, ticker, timeframe));
    } else if (showEth) {
      filtered = localMasterData;
    } else {
      filtered = localMasterData.filter((d) => !d.session || d.session === 'REG' || d.session.includes('REG'));
    }
    
    // Build index map: if we filtered by session, we need to map filtered indices to original barTimestampsMs indices
    let filteredTimestamps: number[];
    if (filtered === localMasterData) {
      filteredTimestamps = barTimestampsMs;
    } else {
      // Re-derive only for session-filtered bars (session filter is rare and stable)
      filteredTimestamps = filtered.map(d =>
        new Date(d.time.replace(' ', 'T') + (d.time.includes('Z') ? '' : 'Z')).getTime()
      );
    }

    if (timeframe === '1D') {
      // In replay mode, drop today's completed bar so it is formed live from RTH bars/ticks
      if (selectedDate && (isReplayMode || globalTime)) {
        filtered = filtered.filter((d) => d.time.slice(0, 10) < selectedDate);
      }
    } else {
      const durationSec = TF_SECONDS[timeframe] || 60;
      const currentBucketStartMs = Math.floor(effectiveCutoff / (durationSec * 1000)) * (durationSec * 1000);
      
      if (latestTick) {
        filtered = filtered.filter((_, i) => filteredTimestamps[i] < currentBucketStartMs);
      } else if (timeframe === '1min') {
        filtered = filtered.filter((_, i) => filteredTimestamps[i] <= effectiveCutoff);
      } else {
        // Higher timeframe bars before the current forming bucket
        filtered = filtered.filter((_, i) => filteredTimestamps[i] < currentBucketStartMs);
      }
    }
    
    // DATA-04: Diagnostic warning when data filtering reduces bar count drastically
    if (filtered.length <= 1 && localMasterData.length > 1) {
      console.warn(`[useChartData ${id}] Diagnostic: Filtered data severely reduced`, {
        rawCount: localMasterData.length,
        filteredCount: filtered.length,
        timeframe,
        effectiveCutoff,
        selectedDate,
        isReplayMode,
        hasGlobalTime: Boolean(globalTime)
      });
    }

    return filtered;
  }, [localMasterData, barTimestampsMs, timeframe, showEth, effectiveCutoff, latestTick, selectedDate, isReplayMode, globalTime]);

  // Resample the filtered data to the target timeframe and synthesize live tick
  const chartData = useMemo(() => {
    let resampled = resampleData(filteredData, timeframe);

    if (timeframe === '1D') {
      if (isReplayMode || globalTime) {
        const offsetHours = getEtUtcOffsetHours(selectedDate);
        const startOfTodayMs = new Date(`${selectedDate}T00:00:00Z`).getTime() + (offsetHours * 3600000);

        // Regular Trading Hours: 09:30 ET to the close (16:00, or 13:00 on early-close days)
        const rthOpenMs = startOfTodayMs + (9.5 * 3600000);
        const rthCloseMs = startOfTodayMs + rthCloseMinutesEt(selectedDate) * 60000;

        const sessionBarsMatch = Boolean(masterData && masterData.length > 0 &&
          (!masterData[0].symbol || masterData[0].symbol.toUpperCase() === ticker.toUpperCase()));
        const candidateBars = sessionBarsMatch
          ? masterData
          : (symbolBars && symbolBars.length > 0) ? symbolBars : localMasterData;

        // FORM-LOOKAHEAD-01: when the real tape is loaded, the forming minute is built from the
        // ticks that have actually printed (the forming-ticks block below), never from the
        // minute bar. A bar's open is the minute's FIRST print, which is still in the future
        // when the playhead sits at or just after the minute boundary -- and step/reset always
        // land exactly on a boundary. Using it made the 1D candle show a price the 5m chart
        // (built from ticks) had not seen yet, until playback crossed into the next minute.
        // Before the first loaded tick the store runs on synthesized bar prices (computeSeekPatch),
        // and so does the live path (isSynthetic); match it, or paused and playing disagree.
        const hasRealTape = tickTimestampsMs.length > 0 && tickTimestampsMs[0] <= effectiveCutoff;

        const todayBars = candidateBars.filter(b => {
          if (!isRthBar(b, ticker)) return false;
          const bMs = new Date(b.time.replace(' ', 'T') + (b.time.includes('Z') ? '' : 'Z')).getTime();
          // `< rthCloseMs`: the closing minute is post-market.
          if (!(bMs >= rthOpenMs && bMs <= effectiveCutoff && bMs < rthCloseMs)) return false;
          if (hasRealTape && bMs + 60000 > effectiveCutoff) return false;
          return true;
        }).map(b => {
          const bMs = new Date(b.time.replace(' ', 'T') + (b.time.includes('Z') ? '' : 'Z')).getTime();
          // CONV-DAILY-01: Protect forming minute bar across entire interval (bar-only mode)
          const isMinuteForming = isReplayMode && bMs <= effectiveCutoff && bMs + 60000 > effectiveCutoff;
          if (isMinuteForming) {
            return {
              ...b,
              high: b.open,
              low: b.open,
              close: b.open,
              volume: 0,
            };
          }
          return b;
        });

        if (todayBars.length > 0) {
          const formingDaily: RawBar = {
            time: `${selectedDate} 12:00:00`,
            open: todayBars[0].open,
            high: todayBars.reduce((m, b) => (b.high > m ? b.high : m), -Infinity),
            low: todayBars.reduce((m, b) => (b.low < m ? b.low : m), Infinity),
            close: todayBars[todayBars.length - 1].close,
            volume: todayBars.reduce((s, b) => s + (b.volume || 0), 0),
            session: 'REG',
            tickCount: todayBars.reduce((s, b) => s + (b.tickCount || 1), 0),
          };

          // Incorporate elapsed ticks from the forming minute
          if (symbolTicks && symbolTicks.length > 0 && effectiveCutoff >= rthOpenMs && effectiveCutoff <= rthCloseMs) {
            const currentMinuteStartMs = Math.floor(effectiveCutoff / 60000) * 60000;
            const formingTicks = symbolTicks.filter(t => {
              const tMs = isoToMs(t.time);
              return tMs >= currentMinuteStartMs && tMs <= effectiveCutoff && isRthTick(t, ticker);
            });
            if (formingTicks.length > 0) {
              formingDaily.high = Math.max(formingDaily.high, ...formingTicks.map(t => t.price));
              formingDaily.low = Math.min(formingDaily.low, ...formingTicks.map(t => t.price));
              formingDaily.close = formingTicks[formingTicks.length - 1].price;
              formingDaily.volume += formingTicks.reduce((s, t) => s + (t.volume || 0), 0);
            }
          } else if (latestTick && latestTick.price && !(latestTick as any).isSynthesized && effectiveCutoff >= rthOpenMs && effectiveCutoff <= rthCloseMs) {
            if (isRthTick(latestTick, ticker)) {
              formingDaily.high = Math.max(formingDaily.high, latestTick.price);
              formingDaily.low = Math.min(formingDaily.low, latestTick.price);
              formingDaily.close = latestTick.price;
              if (latestTick.volume) formingDaily.volume += latestTick.volume;
            }
          }

          resampled = [...resampled, formingDaily];
        } else if (symbolTicks && symbolTicks.length > 0 && effectiveCutoff >= rthOpenMs) {
          // Fallback: build forming daily candle from raw symbol ticks
          const rthTicks = symbolTicks.filter(t => {
            const tMs = isoToMs(t.time);
            return tMs >= rthOpenMs && tMs <= Math.min(effectiveCutoff, rthCloseMs) && isRthTick(t, ticker);
          });
          if (rthTicks.length > 0) {
            const formingDaily: RawBar = {
              time: `${selectedDate} 12:00:00`,
              open: rthTicks[0].price,
              // Loop, not Math.max(...spread): a full RTH tape is 100k+ ticks, past V8's argument limit.
              high: rthTicks.reduce((m, t) => (t.price > m ? t.price : m), -Infinity),
              low: rthTicks.reduce((m, t) => (t.price < m ? t.price : m), Infinity),
              close: rthTicks[rthTicks.length - 1].price,
              volume: rthTicks.reduce((s, t) => s + (t.volume || 0), 0),
              session: 'REG',
              tickCount: rthTicks.length,
            };
            resampled = [...resampled, formingDaily];
          }
        }
      }
    } else if (
      effectiveCutoff &&
      latestTick &&
      symbolTicks &&
      symbolTicks.length > 0 &&
      tickTimestampsMs.length > 0 &&
      tickTimestampsMs[0] <= effectiveCutoff
    ) {
      const durationSec = TF_SECONDS[timeframe] || 60;
      const durationMs = durationSec * 1000;
      const currentBucketStartMs = Math.floor(effectiveCutoff / durationMs) * durationMs;

      // Determine where resampled bars currently end
      let lastBarTimeMs = -1;
      if (resampled.length > 0) {
        const lastBar = resampled[resampled.length - 1];
        lastBarTimeMs = typeof lastBar.time === 'number'
          ? (lastBar.time > 1e11 ? lastBar.time : lastBar.time * 1000)
          : new Date(String(lastBar.time).replace(' ', 'T') + (String(lastBar.time).includes('Z') ? '' : 'Z')).getTime();
      }

      // If resampled ends before currentBucketStartMs, synthesize all elapsed buckets from ticks
      const startMs = lastBarTimeMs >= currentBucketStartMs ? currentBucketStartMs : (lastBarTimeMs > 0 ? lastBarTimeMs + durationMs : 0);

      // Binary search for the first tick >= startMs using pre-cached timestamps
      let lo = 0, hi = tickTimestampsMs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tickTimestampsMs[mid] < startMs) lo = mid + 1;
        else hi = mid;
      }

      if (lo < symbolTicks.length && tickTimestampsMs[lo] <= effectiveCutoff) {
        // Group ticks into buckets of durationMs up to effectiveCutoff
        let currentBucketTicks: MarketTick[] = [];
        let currentBucketMs = -1;

        for (let i = lo; i < symbolTicks.length; i++) {
          const tMs = tickTimestampsMs[i];
          if (tMs > effectiveCutoff) break;

          const t = symbolTicks[i];
          if (!showEth && !isRthTick(t, ticker)) continue;

          const bMs = Math.floor(tMs / durationMs) * durationMs;
          if (bMs < startMs) continue;

          if (currentBucketMs === -1) {
            currentBucketMs = bMs;
            currentBucketTicks = [t];
          } else if (bMs === currentBucketMs) {
            currentBucketTicks.push(t);
          } else {
            // Push completed candle for previous bucket
            if (currentBucketTicks.length > 0) {
              const bTime = getBucketTimestamp(currentBucketMs, timeframe);
              const candle = buildCandleFromTickSlice(
                currentBucketTicks,
                0,
                currentBucketTicks.length - 1,
                bTime,
                currentBucketTicks[0]?.session || 'REG'
              );
              if (candle) {
                if (resampled.length > 0 && resampled[resampled.length - 1].time === bTime) {
                  const last = resampled[resampled.length - 1];
                  resampled = [
                    ...resampled.slice(0, -1),
                    {
                      ...last,
                      high: Math.max(last.high, candle.high),
                      low: Math.min(last.low, candle.low),
                      close: candle.close,
                      volume: (last.volume || 0) + candle.volume,
                    }
                  ];
                } else {
                  resampled.push(candle);
                }
              }
            }
            currentBucketMs = bMs;
            currentBucketTicks = [t];
          }
        }

        // Handle the final (current forming) bucket
        if (currentBucketTicks.length > 0 && currentBucketMs !== -1) {
          const bTime = getBucketTimestamp(currentBucketMs, timeframe);
          const candle = buildCandleFromTickSlice(
            currentBucketTicks,
            0,
            currentBucketTicks.length - 1,
            bTime,
            latestTick.session || 'REG'
          );
          if (candle) {
            if (resampled.length > 0 && resampled[resampled.length - 1].time === bTime) {
              const last = resampled[resampled.length - 1];
              resampled = [
                ...resampled.slice(0, -1),
                {
                  ...last,
                  high: Math.max(last.high, candle.high),
                  low: Math.min(last.low, candle.low),
                  close: candle.close,
                  volume: (last.volume || 0) + candle.volume,
                }
              ];
            } else {
              resampled = [...resampled, candle];
            }
          }
        }
      }
    } else {
      if ((timeframe as string) !== '1min' && (timeframe as string) !== '1D') {
        // Synthesize missing and forming multi-minute/hour candles from 1m candidateBars up to effectiveCutoff
        const durationSec = TF_SECONDS[timeframe] || 60;
        const durationMs = durationSec * 1000;
        const currentBucketStartMs = Math.floor(effectiveCutoff / durationMs) * durationMs;

        const candidateBars = (masterData && masterData.length > 0 && (!masterData[0].symbol || masterData[0].symbol.toUpperCase() === ticker.toUpperCase()))
          ? masterData
          : localMasterData;

        const isLocalCandidate = candidateBars === localMasterData;
        const candidateDurationSec = isLocalCandidate ? (TF_SECONDS[timeframe] || 60) : 60;
        const candidateDurationMs = candidateDurationSec * 1000;

        if (candidateBars && candidateBars.length > 0) {
          let lastBarTimeMs = -1;
          if (resampled.length > 0) {
            const lastBar = resampled[resampled.length - 1];
            lastBarTimeMs = typeof lastBar.time === 'number'
              ? (lastBar.time > 1e11 ? lastBar.time : lastBar.time * 1000)
              : new Date(String(lastBar.time).replace(' ', 'T') + (String(lastBar.time).includes('Z') ? '' : 'Z')).getTime();
          }

          const startMs = lastBarTimeMs >= currentBucketStartMs ? currentBucketStartMs : (lastBarTimeMs > 0 ? lastBarTimeMs + durationMs : 0);

          const validBars = candidateBars.filter(b => {
            if (!showEth && !isRthBar(b, ticker)) return false;
            const bMs = new Date(b.time.replace(' ', 'T') + (b.time.includes('Z') ? '' : 'Z')).getTime();
            return bMs >= startMs && bMs <= effectiveCutoff;
          }).map(b => {
            const bMs = new Date(b.time.replace(' ', 'T') + (b.time.includes('Z') ? '' : 'Z')).getTime();
            // CONV-TIME-01: Protect forming bucket across source duration until bar closes
            const isConstituentForming = isReplayMode && bMs <= effectiveCutoff && bMs + candidateDurationMs > effectiveCutoff;
            if (isConstituentForming) {
              return {
                ...b,
                high: b.open,
                low: b.open,
                close: b.open,
                volume: 0,
              };
            }
            return b;
          });

          if (validBars.length > 0) {
            const extraCandles = resampleData(validBars, timeframe);
            for (const c of extraCandles) {
              if (resampled.length > 0 && resampled[resampled.length - 1].time === c.time) {
                const last = resampled[resampled.length - 1];
                resampled = [
                  ...resampled.slice(0, -1),
                  {
                    ...last,
                    high: Math.max(last.high, c.high),
                    low: Math.min(last.low, c.low),
                    close: c.close,
                    volume: (last.volume || 0) + c.volume,
                  }
                ];
              } else {
                resampled = [...resampled, c];
              }
            }
          }
        }
      }

      if (latestTick) {
        resampled = applyTickToCandles(resampled, latestTick, timeframe);
      }
    }

    return resampled;

    // seekEpoch: not read above, but a seek must yield a NEW chartData so the series is rebuilt
    // even when the playhead lands on the same time/tick React last rendered (RESET-STALE-01).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredData, timeframe, isReplayMode, effectiveCutoff, latestTick, symbolTicks, tickTimestampsMs, selectedDate, ticker, masterData, symbolBars, localMasterData, seekEpoch]);

  return {
    ticker,
    setTicker,
    timeframe,
    setTimeframe,
    showEth,
    setShowEth,
    localMasterData,
    chartData,
    isLoadingHistory,
    loadFailed,
    retryLoad,
    pendingHistoryPrependRef,
  };
}
