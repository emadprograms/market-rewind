/**
 * Saved levels: rays and boxes are kept per stock and session date across reloads, and can be
 * named (OP, CPI, CZI, MAG, Zone, or your own word).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderHook, act, render, fireEvent } from '@testing-library/react';
import { useDrawings, DRAWINGS_STORAGE_KEY } from '../../src/hooks/useDrawings';
import { useChartDrawings } from '../../src/hooks/chart/useChartDrawings';
import { LevelLabelBar } from '../../src/components/LevelLabelBar';
import { HorizontalRayPlugin } from '../../src/lib/HorizontalRayPlugin';
import { RectanglePlugin } from '../../src/lib/RectanglePlugin';

describe('useDrawings: kept per stock and date', () => {
  beforeEach(() => localStorage.clear());

  it('brings the same rays back after a reload (a new hook instance)', () => {
    const first = renderHook(() => useDrawings('2026-12-17'));
    act(() => first.result.current.handleUpdateDrawings('NVDA', 'rays', [{ price: 130, time: 1 as any, label: 'OP' }]));
    first.unmount();

    const saved = JSON.parse(localStorage.getItem(DRAWINGS_STORAGE_KEY) || '{}');
    expect(saved['2026-12-17'].NVDA.rays[0]).toMatchObject({ price: 130, label: 'OP' });

    const second = renderHook(() => useDrawings('2026-12-17'));
    expect(second.result.current.drawings.NVDA.rays).toEqual([{ price: 130, time: 1, label: 'OP' }]);
  });

  it('keeps each date separate and returns to a date\'s levels', () => {
    const { result, rerender } = renderHook(({ date }) => useDrawings(date), { initialProps: { date: '2026-12-17' } });
    act(() => result.current.handleUpdateDrawings('NVDA', 'rays', [{ price: 130, time: 1 as any }]));

    rerender({ date: '2026-12-18' });
    expect(result.current.drawings.NVDA).toBeUndefined();
    act(() => result.current.handleUpdateDrawings('NVDA', 'rays', [{ price: 140, time: 2 as any }]));

    rerender({ date: '2026-12-17' });
    expect(result.current.drawings.NVDA.rays[0].price).toBe(130);
  });

  it('does not save stocks with nothing drawn', () => {
    const { result } = renderHook(() => useDrawings('2026-12-17'));
    act(() => result.current.handleUpdateDrawings('NVDA', 'rays', [{ price: 130, time: 1 as any }]));
    act(() => result.current.handleUpdateDrawings('NVDA', 'rays', []));
    expect(JSON.parse(localStorage.getItem(DRAWINGS_STORAGE_KEY) || '{}')).toEqual({});
  });

  it('starts empty when the saved data is unreadable', () => {
    localStorage.setItem(DRAWINGS_STORAGE_KEY, '{not json');
    const { result } = renderHook(() => useDrawings('2026-12-17'));
    expect(result.current.drawings).toEqual({});
  });
});

describe('useChartDrawings: placing or clicking a level selects it for naming', () => {
  function setup(drawings: any, isDrawingMode: boolean) {
    const handlers: Record<string, (p: any) => void> = {};
    const chart = {
      subscribeClick: (h: any) => { handlers.click = h; },
      unsubscribeClick: vi.fn(),
      subscribeCrosshairMove: (h: any) => { handlers.move = h; },
      unsubscribeCrosshairMove: vi.fn(),
      subscribeDblClick: (h: any) => { handlers.dbl = h; },
      unsubscribeDblClick: vi.fn(),
      timeScale: () => ({ timeToCoordinate: () => 10, width: () => 500 }),
    };
    // 1 price = 1 px, so a ray at 100 sits at y = 100.
    const series = { coordinateToPrice: (y: number) => y, priceToCoordinate: (p: number) => p };
    const onUpdateDrawings = vi.fn();
    const onSelectDrawing = vi.fn();
    renderHook(() =>
      useChartDrawings({
        chartRef: { current: chart as any },
        priceSeriesRef: { current: series as any },
        chartContainerRef: { current: document.createElement('div') },
        isDrawingMode,
        drawType: 'ray',
        rectAnchor: null,
        setRectAnchor: vi.fn(),
        ghostPoint: null,
        setGhostPoint: vi.fn(),
        drawings,
        ticker: 'NVDA',
        onUpdateDrawings,
        onSelectDrawing,
      })
    );
    return { handlers, onUpdateDrawings, onSelectDrawing };
  }

  it('selects a new ray as soon as it is placed', () => {
    const { handlers, onUpdateDrawings, onSelectDrawing } = setup({ rays: [{ price: 50, time: 1 }], rects: [] }, true);
    handlers.click({ point: { x: 100, y: 120 }, time: 5 });
    expect(onUpdateDrawings).toHaveBeenCalledWith('NVDA', 'rays', [{ price: 50, time: 1 }, { price: 120, time: 5 }]);
    expect(onSelectDrawing).toHaveBeenLastCalledWith({ type: 'rays', index: 1 });
  });

  it('outside drawing mode, a click on a ray selects it and a click elsewhere clears it', () => {
    const { handlers, onSelectDrawing, onUpdateDrawings } = setup({ rays: [{ price: 100, time: 1 }], rects: [] }, false);
    handlers.click({ point: { x: 200, y: 103 }, time: 5 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith({ type: 'rays', index: 0 });
    handlers.click({ point: { x: 200, y: 300 }, time: 5 });
    expect(onSelectDrawing).toHaveBeenLastCalledWith(null);
    expect(onUpdateDrawings).not.toHaveBeenCalled();
  });

  it('a double click still deletes the ray under it', () => {
    const { handlers, onUpdateDrawings } = setup({ rays: [{ price: 100, time: 1 }, { price: 200, time: 1 }], rects: [] }, false);
    handlers.dbl({ point: { x: 200, y: 101 }, time: 5 });
    expect(onUpdateDrawings).toHaveBeenCalledWith('NVDA', 'rays', [{ price: 200, time: 1 }]);
  });
});

describe('LevelLabelBar', () => {
  it('names the level with your words', () => {
    const onPick = vi.fn();
    const { getByTestId } = render(<LevelLabelBar kind="rays" onPick={onPick} onClose={vi.fn()} />);
    fireEvent.click(getByTestId('level-label-CPI'));
    expect(onPick).toHaveBeenCalledWith('CPI');
    fireEvent.change(getByTestId('level-label-custom'), { target: { value: 'Abort' } });
    fireEvent.submit(getByTestId('level-label-custom').closest('form')!);
    expect(onPick).toHaveBeenLastCalledWith('Abort');
  });

  it('lets shortcuts through and gives focus back after naming', () => {
    const onKey = vi.fn();
    window.addEventListener('keydown', onKey);
    const { getByTestId } = render(<LevelLabelBar kind="rays" onPick={vi.fn()} onClose={vi.fn()} />);
    const op = getByTestId('level-label-OP');
    op.focus();
    fireEvent.click(op);
    expect(document.activeElement).toBe(document.body);
    op.focus();
    fireEvent.keyDown(op, { key: 'Escape' });
    expect(onKey).toHaveBeenCalledTimes(1);

    const custom = getByTestId('level-label-custom');
    custom.focus();
    fireEvent.change(custom, { target: { value: 'Abort' } });
    fireEvent.submit(custom.closest('form')!);
    expect(document.activeElement).toBe(document.body);
    window.removeEventListener('keydown', onKey);
  });

  it('offers to remove a name only when the level has one', () => {
    const onPick = vi.fn();
    const { queryByTestId, rerender } = render(<LevelLabelBar kind="rays" onPick={onPick} onClose={vi.fn()} />);
    expect(queryByTestId('level-label-clear')).toBeNull();
    rerender(<LevelLabelBar kind="rays" label="OP" onPick={onPick} onClose={vi.fn()} />);
    fireEvent.click(queryByTestId('level-label-clear')!);
    expect(onPick).toHaveBeenCalledWith(undefined);
  });
});

describe('Plugins draw the level name', () => {
  function fakeScope() {
    const fillText = vi.fn();
    const ctx: any = new Proxy({ fillText }, {
      get: (t: any, k) => (k in t ? t[k] : typeof k === 'string' ? vi.fn() : undefined),
      set: (t: any, k, v) => { t[k] = v; return true; },
    });
    return { fillText, target: { useMediaCoordinateSpace: (cb: any) => cb({ context: ctx, mediaSize: { width: 500, height: 300 } }) } };
  }
  const chart: any = { timeScale: () => ({ getVisibleLogicalRange: () => ({ from: 0, to: 10 }), timeToCoordinate: () => 40 }) };
  const series: any = { priceToCoordinate: (p: number) => p };

  it('ray label', () => {
    const plugin = new HorizontalRayPlugin();
    plugin.attached({ chart, series, requestUpdate: () => {} } as any);
    plugin.setRays([{ price: 100, time: 1 as any, label: 'MAG' }]);
    const { fillText, target } = fakeScope();
    plugin.paneViews()[0].renderer()!.draw(target as any);
    expect(fillText).toHaveBeenCalledWith('MAG', 44, 97);
  });

  it('box label', () => {
    const plugin = new RectanglePlugin();
    plugin.attached({ chart, series, requestUpdate: () => {} } as any);
    plugin.setRects([{ p1: { price: 100, time: 1 as any }, p2: { price: 120, time: 2 as any }, label: 'Zone' }]);
    const { fillText, target } = fakeScope();
    plugin.paneViews()[0].renderer()!.draw(target as any);
    // Both corners on one bar: the box is widened 3px each side, so it starts at x = 37.
    expect(fillText).toHaveBeenCalledWith('Zone', 41, 103);
  });
});
