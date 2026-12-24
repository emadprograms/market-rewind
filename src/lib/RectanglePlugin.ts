import type { 
    IChartApi, 
    ISeriesApi, 
    ISeriesPrimitive, 
    ISeriesPrimitivePaneRenderer, 
    ISeriesPrimitivePaneView, 
    Time,
    SeriesPrimitivePaneViewZOrder,
    SeriesAttachedParameter,
    ITimeScaleApi,
    Coordinate
} from 'lightweight-charts';
import type { ChartTarget, ChartScope } from '../types';
import { barReader } from './seriesBars';

export interface Rectangle {
    p1: { price: number; time: Time };
    p2: { price: number; time: Time };
    label?: string;
}

interface RectCoords {
    x1: Coordinate | null;
    y1: Coordinate;
    x2: Coordinate | null;
    y2: Coordinate;
    label?: string;
}

interface RectRenderData {
    rects: RectCoords[];
}

class RectangleRenderer implements ISeriesPrimitivePaneRenderer {
    _data: RectRenderData | null;

    constructor(data: RectRenderData | null) {
        this._data = data;
    }

    draw(target: ChartTarget) {
        target.useMediaCoordinateSpace((scope: ChartScope) => {
            const ctx = scope.context;
            if (!this._data || !this._data.rects || this._data.rects.length === 0) return;

            ctx.save();
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgba(255, 152, 0, 0.8)';
            ctx.fillStyle = 'rgba(255, 152, 0, 0.15)';

            for (const rect of this._data.rects) {
                const { x1, y1, x2, y2 } = rect;
                
                let xStart = x1 === null ? -100 : x1;
                let xEnd = x2 === null ? scope.mediaSize.width + 100 : x2;
                
                if (Math.abs(xStart - xEnd) < 1) {
                    xStart = (xStart - 3) as Coordinate;
                    xEnd = (xEnd + 3) as Coordinate;
                }

                const left = Math.min(xStart, xEnd);
                const top = Math.min(y1, y2);
                const width = Math.abs(xStart - xEnd);
                const height = Math.abs(y1 - y2);

                ctx.beginPath();
                ctx.rect(left, top, width, height);
                ctx.fill();
                ctx.stroke();

                if (rect.label) {
                    // The area's name inside its top-left corner.
                    ctx.save();
                    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
                    ctx.fillStyle = '#ff9800';
                    ctx.textBaseline = 'top';
                    ctx.fillText(rect.label, Math.max(4, left + 4), top + 3);
                    ctx.restore();
                }
            }

            ctx.restore();
        });
    }
}

class RectanglePaneView implements ISeriesPrimitivePaneView {
    _plugin: RectanglePlugin;

    constructor(plugin: RectanglePlugin) {
        this._plugin = plugin;
    }

    zOrder(): SeriesPrimitivePaneViewZOrder {
        return 'bottom';
    }

    renderer(): ISeriesPrimitivePaneRenderer {
        return new RectangleRenderer(this._plugin._getViewData());
    }
}

export class RectanglePlugin implements ISeriesPrimitive<Time> {
    _chart: IChartApi | null;
    _series: ISeriesApi<"Candlestick"> | null;
    _paneViews: RectanglePaneView[];
    _requestUpdate: () => void;
    _rects: Rectangle[];

    constructor() {
        this._chart = null;
        this._series = null;
        this._paneViews = [new RectanglePaneView(this)];
        this._requestUpdate = () => {};
        this._rects = [];
    }

    setRects(rects: Rectangle[]) {
        this._rects = rects;
        this._requestUpdate();
    }

    attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time, "Candlestick">) {
        this._chart = chart as IChartApi;
        this._series = series;
        this._requestUpdate = requestUpdate;
    }

    detached() {
        this._chart = null;
        this._series = null;
    }

    updateAllViews() {
        // Deliberately empty -- see BoundaryLinePlugin for the full rationale.
        // LWC calls this from inside its draw path; requesting an update here makes the
        // chart repaint itself forever. _getViewData() recomputes from the live scale.
    }

    paneViews(): readonly ISeriesPrimitivePaneView[] {
        return this._paneViews;
    }

    _getViewData(): RectRenderData | null {
        if (!this._chart || !this._series || this._rects.length === 0) return null;

        const timeScale = this._chart.timeScale();
        const renderRects = this._rects.map(rect => {
            const y1 = this._series!.priceToCoordinate(rect.p1.price);
            const y2 = this._series!.priceToCoordinate(rect.p2.price);
            
            if (y1 === null || y2 === null) return null;

            let x1 = timeScale.timeToCoordinate(rect.p1.time);
            let x2 = timeScale.timeToCoordinate(rect.p2.time);

            if (x1 === null) x1 = this._getClosestX(rect.p1.time, timeScale);
            if (x2 === null) x2 = this._getClosestX(rect.p2.time, timeScale);

            return { x1, y1, x2, y2, label: rect.label } as RectCoords;
        }).filter((r): r is RectCoords => r !== null);

        return { rects: renderRects };
    }

    _getClosestX(targetTime: Time, timeScale: ITimeScaleApi<Time>): Coordinate | null {
        // Runs on every paint: read bars one at a time instead of copying the whole series
        // (series.data() builds a new object for every bar on each call).
        const { bar, range } = barReader(this._series! as any);
        if (!range) return null;
        const firstBar = bar(range.first);
        const lastBar = bar(range.last);
        if (!firstBar || !lastBar) return null;

        const firstTime = firstBar.time;
        const lastTime = lastBar.time;

        if (targetTime <= firstTime) return -10000 as Coordinate;
        if (targetTime >= lastTime) return timeScale.timeToCoordinate(lastTime);

        const timeAt = (i: number): Time => bar(i)!.time;
        let left = range.first;
        let right = range.last;
        while (left <= right) {
            const mid = Math.floor((left + right) / 2);
            const midTime = timeAt(mid);
            if (midTime === targetTime) {
                return timeScale.timeToCoordinate(midTime);
            } else if (midTime < targetTime) {
                left = mid + 1;
            } else {
                right = mid - 1;
            }
        }

        let closestIdx = right;
        if (left <= range.last && right >= range.first) {
            const leftTime = timeAt(left);
            const rightTime = timeAt(right);
            const timeL = typeof leftTime === 'number' ? leftTime : new Date(leftTime as string).getTime() / 1000;
            const timeR = typeof rightTime === 'number' ? rightTime : new Date(rightTime as string).getTime() / 1000;
            const targetT = typeof targetTime === 'number' ? targetTime : new Date(targetTime as string).getTime() / 1000;

            const diffLeft = Math.abs((timeL as number) - (targetT as number));
            const diffRight = Math.abs((timeR as number) - (targetT as number));
            closestIdx = diffLeft < diffRight ? left : right;
        } else if (left <= range.last) {
            closestIdx = left;
        }

        return timeScale.timeToCoordinate(timeAt(closestIdx));
    }
}
