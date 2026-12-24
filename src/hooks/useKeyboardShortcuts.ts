import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { DrawType, KeyboardAction, RayDrawing, RectDrawing, RectPoint } from '../types';
import { usePlaybackStore } from '../store/usePlaybackStore';
import type { IChartApi } from 'lightweight-charts';

interface UseKeyboardShortcutsParams {
  chartContainerRef: React.RefObject<HTMLDivElement | null>;
  chartRef?: React.MutableRefObject<IChartApi | null>;
  onUpdateDrawings: (ticker: string, type: 'rays' | 'rects', items: RayDrawing[] | RectDrawing[]) => void;
  ticker: string;
  setShowEth: React.Dispatch<React.SetStateAction<boolean>>;
  isSelected: boolean;
  tickers?: string[];
  setTicker?: (ticker: string) => void;
  onToggleMaximize?: () => void;
  /** Trade hotkeys (selected chart only): Alt+Q buy, Alt+W buy half, Alt+A sell, Alt+S sell half,
   *  Alt+B stop to breakeven, Alt+Shift+F close all, Alt+Shift+X close all and cancel resting orders. */
  onTradeKey?: (action: TradeKeyAction) => void;
}

export type TradeKeyAction = 'buy' | 'buyHalf' | 'sell' | 'sellHalf' | 'breakeven' | 'closeAll' | 'flatten';

/** The trade action for an Alt chord, by the key's position (works with Option on a Mac). */
export function tradeKeyFor(e: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'code'>): TradeKeyAction | null {
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.shiftKey) return e.code === 'KeyF' ? 'closeAll' : e.code === 'KeyX' ? 'flatten' : null;
  switch (e.code) {
    case 'KeyQ': return 'buy';
    case 'KeyW': return 'buyHalf';
    case 'KeyA': return 'sell';
    case 'KeyS': return 'sellHalf';
    case 'KeyB': return 'breakeven';
    default: return null;
  }
}

/**
 * Whether the focused control should keep this key to itself.
 *
 * Text boxes keep everything. A slider or dropdown stays focused after a click, and used to silence
 * every shortcut until you clicked elsewhere: a slider now keeps only the keys that move it, and
 * other controls keep all but Escape and the Alt / Ctrl shortcuts.
 */
export function controlKeepsKey(target: EventTarget | null, e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey'>): boolean {
  const el = target as HTMLElement | null;
  const tag = el?.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT' && tag !== 'SELECT') return false;
  const type = tag === 'INPUT' ? (el as HTMLInputElement).type : 'select';
  if (type === 'range') return /^(Arrow|Page|Home$|End$)/.test(e.key);
  if (type === 'select' || type === 'radio' || type === 'checkbox') return !(e.altKey || e.ctrlKey || e.key === 'Escape');
  return true;
}

export function useKeyboardShortcuts({
  chartContainerRef,
  chartRef,
  onUpdateDrawings,
  ticker,
  setShowEth,
  isSelected,
  tickers = [],
  setTicker,
  onToggleMaximize,
  onTradeKey,
}: UseKeyboardShortcutsParams) {
  const [isDrawingMode, setIsDrawingMode] = useState(false);
  const [drawType, setDrawType] = useState<DrawType>('ray');
  const [rectAnchor, setRectAnchor] = useState<RectPoint | null>(null);
  const [ghostPoint, setGhostPoint] = useState<RectPoint | null>(null);
  const [keyboardAction, setKeyboardAction] = useState<KeyboardAction>({ active: false, type: null, value: '' });

  const keyboardInputRef = useRef<HTMLInputElement>(null);
  const keyboardActionRef = useRef(keyboardAction);

  const updateKeyboardAction = useCallback((newState: Partial<KeyboardAction>) => {
    const merged = { ...keyboardActionRef.current, ...newState } as KeyboardAction;
    keyboardActionRef.current = merged;
    setKeyboardAction(merged);
  }, []);

  useEffect(() => {
    if (keyboardAction.active && keyboardInputRef.current) {
      keyboardInputRef.current.focus();
    }
  }, [keyboardAction.active]);

  const onTradeKeyRef = useRef(onTradeKey);
  onTradeKeyRef.current = onTradeKey;

  const currentTickerRef = useRef(ticker);
  const tickersRef = useRef(tickers);
  const setTickerRef = useRef(setTicker);
  useEffect(() => {
    currentTickerRef.current = ticker;
    tickersRef.current = tickers;
    setTickerRef.current = setTicker;
  }, [ticker, tickers, setTicker]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (controlKeepsKey(e.target, e)) return;

      const container = chartContainerRef.current;
      if (!container) return;
      const isHovered = container.matches(':hover') || container.contains(document.activeElement);
      if (!isHovered && !isSelected && !keyboardActionRef.current.active) return;

      if (e.altKey || e.ctrlKey) {
        // Trade hotkeys act only on the selected chart, so two charts never both send an order.
        const tradeAction = tradeKeyFor(e);
        if (tradeAction) {
          if (isSelected && onTradeKeyRef.current) {
            e.preventDefault();
            onTradeKeyRef.current(tradeAction);
          }
          return;
        }

        if (e.altKey && e.key === 'Enter') {
          e.preventDefault();
          if (onToggleMaximize) {
            onToggleMaximize();
          }
          return;
        }

        const keyLower = e.key.toLowerCase();
        const isKeyJ = e.code === 'KeyJ' || e.keyCode === 74 || keyLower === 'j' || keyLower === '∆';
        const isKeyE = e.code === 'KeyE' || e.keyCode === 69 || keyLower === 'e' || keyLower === '´';
        const isKeyR = e.code === 'KeyR' || e.keyCode === 82 || keyLower === 'r' || keyLower === '‰';

        if (isKeyJ && !e.shiftKey) {
          e.preventDefault();
          setDrawType('ray');
          setIsDrawingMode(prev => !prev || drawType !== 'ray');
          setRectAnchor(null);
        }
        if (isKeyE && e.shiftKey) {
          e.preventDefault();
          setShowEth(prev => !prev);
        }
        if (isKeyR && e.shiftKey) {
          e.preventDefault();
          setDrawType('rect');
          setIsDrawingMode(prev => !prev || drawType !== 'rect');
          setRectAnchor(null);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (keyboardActionRef.current.active) {
          updateKeyboardAction({ active: false, type: null, value: '' });
          return;
        }
        setIsDrawingMode(false);
        setRectAnchor(null);
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (keyboardActionRef.current.active) {
          updateKeyboardAction({ value: keyboardActionRef.current.value.slice(0, -1) });
          return;
        }
        onUpdateDrawings(currentTickerRef.current, 'rays', []);
        onUpdateDrawings(currentTickerRef.current, 'rects', []);
      }

      if (e.key === ' ' && !keyboardActionRef.current.active) {
        e.preventDefault();
        const currentTickers = tickersRef.current;
        const currentSetTicker = setTickerRef.current;
        if (currentTickers.length > 0 && currentSetTicker) {
          const currentIndex = currentTickers.indexOf(currentTickerRef.current);
          let nextIndex = 0;
          if (currentIndex !== -1) {
            nextIndex = e.shiftKey ? currentIndex - 1 : currentIndex + 1;
            if (nextIndex >= currentTickers.length) nextIndex = 0;
            if (nextIndex < 0) nextIndex = currentTickers.length - 1;
          }
          currentSetTicker(currentTickers[nextIndex]);
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (e.shiftKey) {
          e.preventDefault();
          usePlaybackStore.getState().stepBackward();
        } else if (chartRef?.current) {
          e.preventDefault();
          const timeScale = chartRef.current.timeScale();
          const visibleRange = timeScale.getVisibleLogicalRange();
          if (visibleRange) {
            const span = visibleRange.to - visibleRange.from;
            const shift = Math.max(1, Math.floor(span * 0.1)); // Shift by 10% of visible range, at least 1 bar
            timeScale.setVisibleLogicalRange({
              from: visibleRange.from - shift,
              to: visibleRange.to - shift,
            });
          }
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        if (e.shiftKey) {
          e.preventDefault();
          usePlaybackStore.getState().stepForward();
        } else if (chartRef?.current) {
          e.preventDefault();
          const timeScale = chartRef.current.timeScale();
          const visibleRange = timeScale.getVisibleLogicalRange();
          if (visibleRange) {
            const span = visibleRange.to - visibleRange.from;
            const shift = Math.max(1, Math.floor(span * 0.1));
            timeScale.setVisibleLogicalRange({
              from: visibleRange.from + shift,
              to: visibleRange.to + shift,
            });
          }
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && e.key !== ' ') {
        if (keyboardActionRef.current.active) {
          // If already active but input not yet focused, append to value
          updateKeyboardAction({ value: (keyboardActionRef.current.value + e.key).toUpperCase() });
          return;
        }

        const isNum = /^[0-9]$/.test(e.key);
        const isLetter = /^[a-zA-Z]$/.test(e.key);

        if (isNum) {
          e.preventDefault();
          updateKeyboardAction({ active: true, type: 'timeframe', value: e.key });
        } else if (isLetter) {
          e.preventDefault();
          updateKeyboardAction({ active: true, type: 'ticker', value: e.key.toUpperCase() });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [chartContainerRef, chartRef, drawType, onUpdateDrawings, setShowEth, updateKeyboardAction, isSelected, onToggleMaximize]);

  return {
    isDrawingMode,
    setIsDrawingMode,
    drawType,
    setDrawType,
    rectAnchor,
    setRectAnchor,
    ghostPoint,
    setGhostPoint,
    keyboardAction,
    updateKeyboardAction,
    keyboardInputRef,
  };
}
