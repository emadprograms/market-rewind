import { useState, useCallback, useEffect, useRef } from 'react';
import type { AllDrawings, TickerDrawings } from '../types';

/**
 * Your rays and boxes, kept for each stock on each session date.
 *
 * They are saved in this browser (localStorage) under the date, so a reload or switching to
 * another day and back brings the same levels back. Stored as { [date]: { [ticker]: drawings } }.
 */
export const DRAWINGS_STORAGE_KEY = 'market-rewind-drawings-v1';

type DrawingsByDate = Record<string, AllDrawings>;

const NO_DRAWINGS: AllDrawings = {};

function readAll(): DrawingsByDate {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(DRAWINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DrawingsByDate) : {};
  } catch {
    return {};
  }
}

function isEmpty(d: TickerDrawings | undefined): boolean {
  return !d || ((d.rays?.length ?? 0) === 0 && (d.rects?.length ?? 0) === 0);
}

function writeAll(all: DrawingsByDate) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  // Drop stocks and dates with nothing drawn, so the saved list stays small.
  const compact: DrawingsByDate = {};
  for (const date of Object.keys(all)) {
    const byTicker: AllDrawings = {};
    for (const ticker of Object.keys(all[date] || {})) {
      if (!isEmpty(all[date][ticker])) byTicker[ticker] = all[date][ticker];
    }
    if (Object.keys(byTicker).length > 0) compact[date] = byTicker;
  }
  try {
    window.localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Storage full or blocked: the drawings still work for this visit.
  }
}

export function useDrawings(selectedDate: string = '') {
  const [all, setAll] = useState<DrawingsByDate>(() => readAll());
  const dateRef = useRef(selectedDate);
  dateRef.current = selectedDate;

  const firstWrite = useRef(true);
  useEffect(() => {
    // Skip the first run: it would only write back what was just read.
    if (firstWrite.current) {
      firstWrite.current = false;
      return;
    }
    writeAll(all);
  }, [all]);

  const handleUpdateDrawings = useCallback((ticker: string, type: 'rays' | 'rects', items: any[]) => {
    setAll(prev => {
      const date = dateRef.current;
      const forDate = prev[date] || {};
      const currentTickerDrawings = forDate[ticker] || { rays: [], rects: [] };

      // Basic shallow comparison to avoid unnecessary state updates
      if (currentTickerDrawings[type] === items) return prev;

      return {
        ...prev,
        [date]: {
          ...forDate,
          [ticker]: {
            ...currentTickerDrawings,
            [type]: items
          }
        }
      };
    });
  }, []);

  return {
    drawings: all[selectedDate] || NO_DRAWINGS,
    handleUpdateDrawings
  };
}
