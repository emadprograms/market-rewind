import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { GroupColor } from '../types';

interface WorkspaceState {
  selectedId: string | null;
  tickers: Record<string, string>; // chartId -> ticker
  groups: Record<string, GroupColor>; // chartId -> group color
  groupTickers: Record<string, string>; // group color -> ticker
  timeframes: Record<string, import('../types').Timeframe>; // chartId -> timeframe
  theme: 'light' | 'dark' | 'oled';
  /** Pause the replay when a candle closes past one of your levels. */
  pauseAtLevels: boolean;
  /** Your usual dollar risk per trade, for sizing on the order ticket (null = not set). */
  riskPerTrade: number | null;
  /** Yesterday's high, low and close on the charts. */
  showYesterdayLevels: boolean;
  /** VWAP and EMA lines, each chart on its own (chartId -> on). */
  vwapByChart: Record<string, boolean>;
  emaByChart: Record<string, boolean>;
  /** The old switches for all charts at once: what a chart you haven't switched yourself starts from. */
  showVwap: boolean;
  showEma: boolean;
  /** Distance of the ticket's ATR stop, in ATRs. */
  atrMultiple: number;

  // Actions
  setSelectedId: (id: string) => void;
  setTicker: (id: string, ticker: string) => void;
  setGroup: (id: string, group: GroupColor) => void;
  setGroupTicker: (group: GroupColor, ticker: string) => void;
  setTimeframe: (id: string, tf: import('../types').Timeframe) => void;
  cycleTheme: () => void;
  setPauseAtLevels: (on: boolean) => void;
  setRiskPerTrade: (dollars: number | null) => void;
  setShowYesterdayLevels: (on: boolean) => void;
  setChartVwap: (id: string, on: boolean) => void;
  setChartEma: (id: string, on: boolean) => void;
  setAtrMultiple: (multiple: number) => void;
}

const validateTicker = (ticker: string): string => {
  const sanitized = ticker.trim().toUpperCase();
  if (sanitized.length === 0 || sanitized.length > 20) {
    console.warn(`Invalid ticker length: ${ticker}`);
  }
  if (!/^[A-Z0-9.\- ]+$/.test(sanitized)) {
    console.warn(`Invalid ticker characters: ${ticker}`);
  }
  return sanitized;
};

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      selectedId: null,
      tickers: {},
      groups: {},
      groupTickers: { red: 'AAPL', blue: 'AAPL', green: 'AAPL', yellow: 'AAPL' },
      timeframes: {},
      theme: 'oled',
      pauseAtLevels: true,
      riskPerTrade: null,
      setRiskPerTrade: (dollars) => set({ riskPerTrade: dollars }),
      showYesterdayLevels: true,
      vwapByChart: {},
      emaByChart: {},
      showVwap: false,
      showEma: false,
      atrMultiple: 1.5, // the trading terminal's default
      setShowYesterdayLevels: (on) => set({ showYesterdayLevels: on }),
      setChartVwap: (id, on) => set((state) => ({ vwapByChart: { ...state.vwapByChart, [id]: on } })),
      setChartEma: (id, on) => set((state) => ({ emaByChart: { ...state.emaByChart, [id]: on } })),
      setAtrMultiple: (multiple) => set({ atrMultiple: multiple }),

      setPauseAtLevels: (on) => set({ pauseAtLevels: on }),
      setSelectedId: (id) => set({ selectedId: id }),
      
      setTicker: (id, ticker) => {
        const validated = validateTicker(ticker);
        set((state) => {
          const group = state.groups[id] || 'none';
          const nextTickers = { ...state.tickers, [id]: validated };
          const nextGroupTickers = { ...state.groupTickers };
          
          if (group !== 'none') {
            nextGroupTickers[group] = validated;
          }
          
          return {
            tickers: nextTickers,
            groupTickers: nextGroupTickers
          };
        });
      },

      setGroup: (id, group) => {
        const allowedGroups: GroupColor[] = ['none', 'red', 'blue', 'green', 'yellow'];
        if (!allowedGroups.includes(group)) {
          console.warn(`Invalid group color provided: ${group}. Reverting to 'none'.`);
          set((state) => ({
            groups: { ...state.groups, [id]: 'none' },
          }));
          return;
        }

        set((state) => {
          const nextGroups = { ...state.groups, [id]: group };
          const nextTickers = { ...state.tickers };
          const nextGroupTickers = { ...state.groupTickers };
          
          if (group !== 'none') {
            if (!nextGroupTickers[group]) {
              // If group has no ticker yet, adopt the chart's current ticker
              nextGroupTickers[group] = state.tickers[id] || 'SPY';
            }
            // Ensure individual ticker matches group ticker
            nextTickers[id] = nextGroupTickers[group];
          }

          return {
            groups: nextGroups,
            tickers: nextTickers,
            groupTickers: nextGroupTickers
          };
        });
      },

      setGroupTicker: (group, ticker) => {
        if (group === 'none') return;
        const validated = validateTicker(ticker);
        set((state) => ({
          groupTickers: { ...state.groupTickers, [group]: validated },
        }));
      },

      setTimeframe: (id, tf) => {
        set((state) => ({
          timeframes: { ...state.timeframes, [id]: tf },
        }));
      },
      
      cycleTheme: () => {
        set((state) => {
          const nextTheme = state.theme === 'oled' ? 'dark' : state.theme === 'dark' ? 'light' : 'oled';
          return { theme: nextTheme };
        });
      },
    }),
    {
      name: 'workspace-storage', // unique name for localStorage key
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ groups: state.groups, groupTickers: state.groupTickers, tickers: state.tickers, timeframes: state.timeframes, theme: state.theme, pauseAtLevels: state.pauseAtLevels, riskPerTrade: state.riskPerTrade, showYesterdayLevels: state.showYesterdayLevels, vwapByChart: state.vwapByChart, emaByChart: state.emaByChart, showVwap: state.showVwap, showEma: state.showEma, atrMultiple: state.atrMultiple }),
    }
  )
);

export const getEffectiveTicker = (id: string) => {
  const { groups, groupTickers, tickers } = useWorkspaceStore.getState();
  const group = groups[id] || 'none';
  
  if (group !== 'none' && groupTickers[group]) {
    return groupTickers[group];
  }
  
  return tickers[id] || '';
};
