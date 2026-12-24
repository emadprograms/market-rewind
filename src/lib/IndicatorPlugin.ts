import type {
  IChartApi, ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, ISeriesPrimitivePaneView,
  SeriesAttachedParameter, SeriesPrimitivePaneViewZOrder, Time,
} from 'lightweight-charts';
import type { ChartScope, ChartTarget, MarketTick, Timeframe } from '../types';
import { barReader } from './seriesBars';
import { buildVwapTape, lastAtOrBefore, RunningEma, vwapBuckets, vwapPoints, type VwapBucket, type VwapTape } from './indicators';

export const VWAP_COLOR = '#c792ea';
export const EMA_LINES = [
  { period: 9, color: '#ffb74d' },
  { period: 20, color: '#4fc3f7' },
] as const;

export interface IndicatorConfig {
  showVwap: boolean;
  showEma: boolean;
  timeframe: Timeframe;
  date: string;
  ticks: readonly MarketTick[] | undefined;
}

type Bar = { time: Time; close: number };
const EMPTY_TAPE: VwapTape = { ms: new Float64Array(0), value: new Float64Array(0) };

/**
 * Draws VWAP and the EMAs over the candles.
 *
 * They are worked out while the chart paints, from the candles being painted and the playhead, so
 * playback needs no extra subscription and the lines cannot run ahead of (or behind) the candles.
 * A drawing on the price series rather than extra series: it never changes the price scale.
 */
export class IndicatorPlugin implements ISeriesPrimitive<Time> {
  private config: IndicatorConfig | null = null;
  private tape: VwapTape = EMPTY_TAPE;
  private buckets: VwapBucket[] = [];
  private emas: RunningEma[] = [];
  /** Time and close of the last closed candle in `emas`, and the first candle's time. */
  private emaKey: { first: unknown; time: unknown; close: number } | null = null;
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdate: () => void = () => {};
  private readonly panes: ISeriesPrimitivePaneView[];
  private readonly axis: ISeriesPrimitiveAxisView[];

  constructor(private readonly nowMs: () => number | null) {
    const renderer = {
      draw: (target: unknown) => (target as ChartTarget).useMediaCoordinateSpace((scope: ChartScope) => this.draw(scope)),
    };
    this.panes = [{ zOrder: (): SeriesPrimitivePaneViewZOrder => 'normal', renderer: () => renderer as any }];
    this.axis = [{
      coordinate: () => this.vwapY() ?? 0,
      text: () => `VWAP ${this.series?.priceFormatter().format(this.vwapNow() ?? 0) ?? ''}`,
      textColor: () => '#000000',
      backColor: () => VWAP_COLOR,
      visible: () => this.vwapY() !== null,
    }];
  }

  setConfig(config: IndicatorConfig): void {
    const old = this.config;
    this.config = config;
    if (!config.showVwap) {
      this.tape = EMPTY_TAPE;
      this.buckets = [];
    } else if (!old?.showVwap || old.ticks !== config.ticks || old.date !== config.date || old.timeframe !== config.timeframe) {
      this.tape = config.timeframe === '1D' ? EMPTY_TAPE : buildVwapTape(config.ticks, config.date);
      this.buckets = vwapBuckets(this.tape, config.timeframe);
    }
    this.requestUpdate();
  }

  attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time, 'Candlestick'>): void {
    this.chart = chart as IChartApi;
    this.series = series;
    this.requestUpdate = requestUpdate;
    requestUpdate();
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = () => {};
  }

  // Empty on purpose: asking for a repaint from here never settles (primitiveUpdateContract.test.ts).
  updateAllViews() {}
  paneViews(): readonly ISeriesPrimitivePaneView[] { return this.panes; }
  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] { return this.buckets.length > 0 ? this.axis : []; }

  /** VWAP at the playhead, or null before 09:30. */
  vwapNow(): number | null {
    const now = this.nowMs();
    const i = now === null ? -1 : lastAtOrBefore(this.tape.ms, now);
    return i < 0 ? null : this.tape.value[i];
  }

  private vwapY(): number | null {
    const value = this.vwapNow();
    return value === null || !this.series ? null : this.series.priceToCoordinate(value);
  }

  /** The EMA values for the painted candles; the last one follows the forming candle. */
  emaValues(): { first: number; lines: { color: string; period: number; values: (number | null)[]; live: number | null }[] } | null {
    if (!this.series) return null;
    const { bar, range } = barReader<Bar>(this.series as any);
    if (!range) return null;
    const closedCount = range.last - range.first;
    const at = (i: number) => bar(range.first + i);
    const done = this.emas[0]?.values.length ?? 0;
    const lastDone = done > 0 ? at(done - 1) : null;
    const same = this.emaKey && done > 0 && done <= closedCount && at(0)?.time === this.emaKey.first
      && lastDone?.time === this.emaKey.time && lastDone?.close === this.emaKey.close;
    if (!same) this.emas = EMA_LINES.map((l) => new RunningEma(l.period));
    let closed: Bar | null = null;
    if (!same && closedCount > 0) {
      const all = this.series.data() as unknown as Bar[];
      for (let i = 0; i < closedCount; i++) for (const ema of this.emas) ema.push((closed = all[i]).close);
    } else {
      for (let i = done; i < closedCount; i++) for (const ema of this.emas) ema.push((closed = at(i)!).close);
    }
    if (closed) this.emaKey = { first: at(0)?.time, time: closed.time, close: closed.close };
    const live = at(closedCount);
    return {
      first: range.first,
      lines: this.emas.map((ema, i) => ({ ...EMA_LINES[i], values: ema.values, live: live ? ema.peek(live.close) : null })),
    };
  }

  private draw({ context: ctx }: ChartScope): void {
    const { chart, series, config } = this;
    if (!chart || !series || !config) return;
    const scale = chart.timeScale();
    const visible = scale.getVisibleLogicalRange();
    if (!visible) return;
    ctx.save();
    ctx.lineWidth = 1.5;

    const line = (color: string, points: Iterable<readonly [x: number | null, value: number]>) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      let started = false;
      for (const [x, value] of points) {
        const y = series.priceToCoordinate(value);
        if (x === null || y === null) continue;
        if (started) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        started = true;
      }
      ctx.stroke();
    };

    if (config.showEma) {
      const ema = this.emaValues();
      for (const { color, values, live } of ema?.lines ?? []) {
        // One candle past either edge, so the line runs off the screen instead of stopping short.
        const from = Math.max(0, Math.floor(visible.from) - ema!.first - 1);
        const to = Math.min(values.length, Math.ceil(visible.to) - ema!.first + 1);
        const points: [number | null, number][] = [];
        for (let i = from; i <= to; i++) {
          const value = i === values.length ? live : values[i];
          if (value !== null) points.push([scale.logicalToCoordinate((ema!.first + i) as any), value]);
        }
        line(color, points);
      }
    }

    const now = this.nowMs();
    if (config.showVwap && now !== null) {
      line(VWAP_COLOR, vwapPoints(this.tape, this.buckets, now).map((p) => [scale.timeToCoordinate(p.time as Time), p.value] as const));
    }
    ctx.restore();
  }
}
