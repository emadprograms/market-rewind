# Handover: 1D and 5m charts show different prices at session start until the next step

Status: **fixed** on `main` (2026-12-18, PREMARKET-QUOTE-01). Reproduced earlier on `f116e1e` against the real tick lake.

What changed:
- `withBarQuotes` in `src/store/usePlaybackStore.ts` gives every symbol in `barsBySymbol` a quote at the
  playhead from its own 1-minute bars until its first real tick prints (seek, step, per-frame advance,
  tick-by-tick steps, and when bars arrive after the seek). A real tick always wins; the session label
  comes from the bar or `sessionLabelFor`.
- `useChartLifecycle` no longer falls back to the chart's own last candle for the Bid/Ask lines once the
  playhead is placed and the store holds that symbol's bars. With no bar yet at the playhead (for
  example a date with no premarket bars, before 09:30) the lines stay hidden until a quote exists.
- Tests: `tests/unit/premarketQuote.test.ts` (store) and `tests/unit/premarketQuoteCharts.test.tsx`
  (a 5m and a 1D chart on NVDA draw the same Bid/Ask at load; on the old code 1D drew 122.91 vs 129.82).
- Not run here: the real-lake browser check below (no tick lake or browser in that environment).

## The symptom (as reported)

After a page reload, the 1D chart and the 5m chart mark different prices (the Bid/Ask lines and
their axis labels). Both agree once the user steps to the next minute (09:10 -> 09:11/09:12).

## Reproduced, with numbers

Reload with a saved layout whose two charts show **NVDA** (session ticker AAPL), start 09:10, Dec 17 data:

| Moment | 5m chart Bid / Ask | 1D chart Bid / Ask |
|---|---|---|
| Load, playhead 09:10:00 | 129.82 / 129.84 | **122.91 / 122.93** |
| After one step (09:12:00) | 129.93 / 130.25 | 129.93 / 130.25 |

Screenshots of exactly this were taken at the time; rerun the steps below to regenerate them.

The 122.92 on the 1D chart is **yesterday's daily close** (the 1D chart's `data-last-bar-close` is
122.92, last bar `2026-12-16 12:00:00`). The lines are that close plus/minus 0.01.

The session ticker (AAPL) does NOT show it: both charts showed 327.16 / 327.18 at load. That is why it
can look intermittent.

## Root cause

Two things combine.

1. **No quote exists for a non-session symbol until its first real tick prints.**
   `computeSeekPatch` and `advanceSimulationTime` in `src/store/usePlaybackStore.ts` (the synthesized
   tick at lines ~265-300 and ~520-560) build a stand-in tick from `findBarAtOrBefore(masterData, ...)`.
   `masterData` holds only the **session ticker's** bars, so `latestTickBySymbol` gets an entry for AAPL
   and never for NVDA. The first NVDA print is ~09:10:03, after the 09:10:00 playhead.
   (Commit `b860b41` added `barsBySymbol`, per-symbol 1-minute bars, but nothing synthesizes a tick from it.)

2. **Each chart then falls back to ITS OWN last candle close for the Bid/Ask lines.**
   `src/hooks/useChartLifecycle.ts`:
   - line ~780: `fallbackClose = lastCandleRef.current?.close ?? chartData[last].close`, then
     `updateBidAskPriceLines(lastConsumedTickRef.current, fallbackClose)`
   - lines ~1298-1311 (the paused subscriber): `lastPrice` is the last `localMasterData` bar's close at
     or before the playhead, then `updateBidAskPriceLines(latestTick, lastPrice)`
   - `updateBidAskPriceLines` (line ~407) turns that into `price -/+ 0.01`.

   The 5m chart's last candle is the premarket 09:10 bar (129.83). The 1D chart is RTH-only, so before
   09:30 its last candle is **yesterday's** (122.92). Same symbol, two different "last prices".

Once a real tick exists, `latestTickBySymbol[symbol]` is set and both charts use it, so they agree.
That is the "synced after the next minute" the user sees.

The RTH-only 1D chart having no candle for today before 09:30 is **by design** and is not the bug.
The Bid/Ask lines are a live quote and must not depend on a chart's timeframe.

## What this is NOT (so nobody re-fixes the wrong thing)

Already fixed and on `main`; these are different bugs with a similar look:
- 1D candle used a future price at minute boundaries (`FORM-LOOKAHEAD-01`, commit `dd4781d`).
- Reset left played candles on screen (`RESET-STALE-01`, `dd4781d`).
- 1D charts on a non-session ticker formed the daily candle from the current minute only (`b860b41`).

## Suggested fix (not implemented; verify before adopting)

Goal: one price source per symbol at the playhead, used by every chart.

1. Give every symbol with bars a quote at the playhead even before its first tick: when
   `latestTickBySymbol[sym]` would be empty, synthesize it from `barsBySymbol[sym]` (the last 1-minute
   bar at or before the playhead, the same way the session ticker's is built from `masterData`).
   Keep the session label from `sessionLabelFor` (see `src/lib/timezones.ts`), not `'REG'`.
2. In `useChartLifecycle`, stop using the chart's own candle close as the Bid/Ask fallback. Read the
   symbol's latest tick/bar from the playback store so the 1D, 5m and any other timeframe agree.
3. The shared synthesized spread (+/-0.01) is cosmetic; a real tick replaces it at the first print.
   Decide whether the line should be hidden until a real quote exists instead.

## Acceptance test

- Persist a layout with both charts on a NVDA/TSLA (not the session ticker), reload, initialize at
  09:10: Bid and Ask on the 1D and 5m charts must be identical, and identical after stepping.
- Also check: session ticker, 3 or 4 charts on one symbol, charts in a color group, start at 09:30
  and at 09:10, a date with no premarket bars.
- Add a unit test around `computeSeekPatch`: with `barsBySymbol` for a second symbol and no ticks yet,
  `latestTickBySymbol` has an entry for it.
- Add a hook test (pattern: `tests/unit/resetStaleCandles.test.tsx`) that two `useChartLifecycle`
  instances (`5min`, `1D`) on one symbol call `createPriceLine` with equal prices at load.

## How to reproduce (real data)

Needs the tick lake on the external drive. The backend on :8765 may be hung (see
`docs/ISSUES-2026-12-18.md`); run a fresh one on another port:

```bash
PYTHONPATH=. ../data-harvester/.venv/bin/python backend/streaming_service/server.py --port 8766
VITE_STREAMING_URL=http://localhost:8766 VITE_WS_URL=ws://localhost:8766 npx vite --port 3010 --strictPort
```

Then in a Playwright/browser session on http://localhost:3010:
1. Open the app; in the console run
   `const ws=(await import('/src/store/useWorkspaceStore.ts')).useWorkspaceStore; ws.getState().setTicker('0','NVDA'); ws.getState().setTicker('1','NVDA')`
2. Reload. Choose ticker AAPL, keep start 09:10, click Initialize Market Simulator.
3. Compare the Bid/Ask labels on the 5m and 1D charts, then click Step Forward and compare again.
   (`.chart-card` elements also expose `data-last-bar-close`; the store is `window.usePlaybackStore`.)

Note: the dev server is needed (not `vite preview`) so `import('/src/...')` works.

## Related, lower priority

- Open items still listed in `docs/ISSUES-2026-12-18.md` may overlap (O3 session labels).
- Unit tests that call `computeSeekPatch` without `barsBySymbol` will keep passing; add new cases
  rather than changing existing expectations.
