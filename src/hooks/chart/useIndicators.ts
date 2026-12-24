import { useEffect, useRef } from 'react';
import type { ISeriesApi } from 'lightweight-charts';
import { IndicatorPlugin } from '../../lib/IndicatorPlugin';
import { usePlaybackStore } from '../../store/usePlaybackStore';
import type { Timeframe } from '../../types';

/** VWAP and the EMAs on one chart, when switched on in the chart's settings menu. */
export function useIndicators({ priceSeriesRef, isHydrated, ticker, timeframe, selectedDate, showVwap, showEma }: {
  priceSeriesRef: React.MutableRefObject<ISeriesApi<'Candlestick'> | null>;
  isHydrated: boolean;
  ticker: string;
  timeframe: Timeframe;
  selectedDate: string;
  showVwap: boolean;
  showEma: boolean;
}) {
  const sym = ticker.toUpperCase();
  const ticks = usePlaybackStore((s) => (showVwap ? s.ticksBySymbol?.[sym] : undefined));
  const pluginRef = useRef<IndicatorPlugin | null>(null);
  const on = showVwap || showEma;

  useEffect(() => {
    const series = priceSeriesRef.current;
    if (!on || !isHydrated || !series) return;
    const plugin = new IndicatorPlugin(() => usePlaybackStore.getState().currentTime);
    series.attachPrimitive(plugin);
    pluginRef.current = plugin;
    return () => {
      pluginRef.current = null;
      try { series.detachPrimitive(plugin); } catch { /* series already gone */ }
    };
  }, [on, isHydrated, priceSeriesRef]);

  useEffect(() => {
    pluginRef.current?.setConfig({ showVwap, showEma, timeframe, date: selectedDate, ticks });
  }, [on, isHydrated, showVwap, showEma, timeframe, selectedDate, ticks]);
}
