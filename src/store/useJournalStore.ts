import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { JournalRow } from '../lib/tradeJournal';

/**
 * Your finished practice trades, kept in this browser per session date, so a reload or replaying
 * another day does not lose them.
 */
interface JournalState {
  byDate: Record<string, JournalRow[]>;
  /** The session date the app is on (not saved). */
  currentDate: string;
  setCurrentDate: (date: string) => void;
  /** Add or update rows (matched by key) for their date. */
  record: (rows: JournalRow[]) => void;
  clearDate: (date: string) => void;
}

export const useJournalStore = create<JournalState>()(
  persist(
    (set) => ({
      byDate: {},
      currentDate: '',
      setCurrentDate: (date) => set({ currentDate: date }),
      record: (rows) =>
        set((state) => {
          if (rows.length === 0) return state;
          let changed = false;
          const byDate = { ...state.byDate };
          for (const row of rows) {
            const list = byDate[row.date] ? [...byDate[row.date]] : [];
            const i = list.findIndex((r) => r.key === row.key);
            if (i === -1) {
              list.push(row);
              changed = true;
            } else if (JSON.stringify(list[i]) !== JSON.stringify(row)) {
              list[i] = row;
              changed = true;
            }
            list.sort((a, b) => a.entryMs - b.entryMs);
            byDate[row.date] = list;
          }
          return changed ? { byDate } : state;
        }),
      clearDate: (date) =>
        set((state) => {
          const byDate = { ...state.byDate };
          delete byDate[date];
          return { byDate };
        }),
    }),
    {
      name: 'market-rewind-journal-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ byDate: state.byDate }),
    }
  )
);
