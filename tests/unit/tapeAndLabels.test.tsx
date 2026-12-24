/** The all-symbols tape and its export stop at the playhead; slider labels never touch. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { TimeAndSales } from '../../src/components/TimeAndSales';
import { labelsThatFit, PlaybackBar } from '../../src/components/PlaybackBar';
import { tapeCsv } from '../../src/lib/tapeCsv';
import { usePlaybackStore } from '../../src/store/usePlaybackStore';

const tick = (t: string, symbol: string, price: number) =>
  ({ time: `2026-12-23 ${t}`, symbol, price, bid: price, ask: price + 0.5, volume: 1, session: 'REG' }) as any;

describe('Time & Sales', () => {
  beforeEach(() => {
    usePlaybackStore.getState().reset();
    usePlaybackStore.getState().setBufferedTicks([
      tick('14:30:00.250', 'NVDA', 134), tick('14:30:01', 'TSLA', 400), tick('14:30:02', 'NVDA', 133), tick('14:30:09', 'TSLA', 999),
    ]);
    usePlaybackStore.getState().seekTickTime(Date.parse('2026-12-23T14:30:05Z'));
  });

  it('ALL shows every symbol, each coloured against its own last price', () => {
    const { getAllByTestId, getByTestId } = render(<TimeAndSales isOpen onClose={() => {}} symbol="NVDA" />);
    expect(getAllByTestId('tape-row')).toHaveLength(2);
    fireEvent.click(getByTestId('tape-all-symbols'));
    const rows = getAllByTestId('tape-row');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/134\.00.*NVDA/), expect.stringMatching(/400\.00.*TSLA/), expect.stringMatching(/133\.00.*NVDA/),
    ]);
    expect(rows.map((r) => r.style.color)).toEqual(['rgb(38, 166, 154)', 'rgb(38, 166, 154)', 'rgb(239, 83, 80)']);
  });

  it('exports only what the replay has reached', async () => {
    let blob: Blob | null = null;
    const create = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { getByTestId } = render(<TimeAndSales isOpen onClose={() => {}} symbol="NVDA" />);
    fireEvent.click(getByTestId('tape-all-symbols'));
    fireEvent.click(getByTestId('tape-export'));
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('tape-all-2026-12-23.csv');
    const text = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blob!); });
    expect(text.trim().split('\n')).toHaveLength(4);
    expect(text).not.toContain('999');
    click.mockRestore();
  });

  it('writes New York times with milliseconds', () => {
    expect(tapeCsv([tick('14:30:00.250', 'NVDA', 134)])).toBe('Date,Time (ET),Symbol,Price,Bid,Ask,Volume\n2026-12-23,09:30:00.250,NVDA,134,134,134.5,1\n');
  });
});

describe('slider time labels', () => {
  // 08:30 to 16:00, a mark every half hour; the start, 09:30 and the end are the important ones.
  const marks = Array.from({ length: 16 }, (_, i) => ({ timeMs: i, percent: (i / 15) * 100, isMajor: i === 0 || i === 2 || i === 15 }));
  it('never touch from the narrowest slider up, and always keep start, 09:30 and end', () => {
    for (let width = 320; width <= 2000; width += 7) {
      const shown = labelsThatFit(marks, width);
      for (const i of [0, 2, 15]) expect(shown.has(i)).toBe(true);
      const spans = marks.filter((m) => shown.has(m.timeMs)).map((m) => {
        const left = m.percent === 0 ? 0 : m.percent === 100 ? width - 27 : (m.percent / 100) * width - 13.5;
        return [left, left + 27];
      });
      for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1]);
    }
  });
  it('shows them all when there is room or the width is unknown', () => {
    expect(labelsThatFit(marks, 1000).size).toBe(16);
    expect(labelsThatFit(marks, 0).size).toBe(16);
  });
  it('are measured even though the slider appears only after the session has loaded', () => {
    const observed: { el: Element; tell: () => void }[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: () => void) {}
      observe(el: Element) { observed.push({ el, tell: this.cb }); }
      disconnect() {}
      unobserve() {}
    });
    usePlaybackStore.getState().reset();
    const { getAllByTestId, queryAllByTestId } = render(
      <PlaybackBar totalRealized={0} totalUnrealized={0} isDbLoaded sessionTicker="NVDA" onResetToOpen={() => {}} minStepMinutes={1} />);
    expect(queryAllByTestId('timeline-label')).toHaveLength(0);
    act(() => {
      usePlaybackStore.getState().setBufferedTicks([tick('14:10:00', 'NVDA', 134), tick('14:30:02', 'NVDA', 133)]);
      usePlaybackStore.getState().seekTickTime(Date.parse('2026-12-23T14:10:00Z'));
    });
    const all = getAllByTestId('timeline-label').length;
    expect(observed).toHaveLength(1);
    Object.defineProperty(observed[0].el, 'clientWidth', { value: 354 });
    act(() => observed[0].tell());
    const shown = getAllByTestId('timeline-label').map((l) => l.textContent);
    expect(shown.length).toBeLessThan(all);
    expect(shown).toEqual(expect.arrayContaining(['08:30', '09:30', '16:00']));
    expect(shown).not.toContain('09:00');
    vi.unstubAllGlobals();
  });
});
