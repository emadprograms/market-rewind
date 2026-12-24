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

export interface HorizontalRay {
    price: number;
    time: Time;
    label?: string;
}

interface RayPoint {
    x: Coordinate | null;
    y: Coordinate;
    label?: string;
}

interface RayRenderData {
    rays: RayPoint[];
}

class HorizontalRayRenderer implements ISeriesPrimitivePaneRenderer {
    _data: RayRenderData | null;

    constructor(data: RayRenderData | null) {
        this._data = data;
    }

    draw(target: ChartTarget) {
        target.useMediaCoordinateSpace((scope: ChartScope) => {
            const ctx = scope.context;
            if (!this._data || !this._data.rays || this._data.rays.length === 0) return;

            ctx.save();
            ctx.strokeStyle = '#ff9800';
            ctx.lineWidth = 2; // Made thicker per request
            ctx.setLineDash([6, 4]); // Made dashed per request
            ctx.globalAlpha = 0.9;

            const rightEdge = scope.mediaSize.width;

            for (const ray of this._data.rays) {
                if (ray.x === null) continue;
                
                ctx.beginPath();
                ctx.moveTo(ray.x, ray.y);
                ctx.lineTo(rightEdge, ray.y);
                ctx.stroke();

                if (ray.label) {
                    // The level's name, just above the line where the ray starts.
                    ctx.save();
                    ctx.setLineDash([]);
                    ctx.globalAlpha = 1;
                    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
                    ctx.fillStyle = '#ff9800';
                    ctx.textBaseline = 'bottom';
                    ctx.fillText(ray.label, Math.max(4, ray.x + 4), ray.y - 3);
                    ctx.restore();
                }
            }

            ctx.restore();
        });
    }
}

class HorizontalRayPaneView implements ISeriesPrimitivePaneView {
    _plugin: HorizontalRayPlugin;

    constructor(plugin: HorizontalRayPlugin) {
        this._plugin = plugin;
    }

    zOrder(): SeriesPrimitivePaneViewZOrder {
        return 'top';
    }

    renderer(): ISeriesPrimitivePaneRenderer {
        return new HorizontalRayRenderer(this._plugin._getViewData());
    }
}

export class HorizontalRayPlugin implements ISeriesPrimitive<Time> {
    _chart: IChartApi | null;
    _series: ISeriesApi<"Candlestick"> | null;
    _paneViews: HorizontalRayPaneView[];
    _requestUpdate: () => void;
    _rays: HorizontalRay[];

    constructor() {
        this._chart = null;
        this._series = null;
        this._paneViews = [new HorizontalRayPaneView(this)];
        this._requestUpdate = () => {};
        this._rays = [];
    }

    setRays(rays: HorizontalRay[]) {
        this._rays = rays;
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

    _getViewData(): RayRenderData | null {
        if (!this._chart || !this._series || this._rays.length === 0) return null;

        const timeScale = this._chart.timeScale();
        const visibleRange = timeScale.getVisibleLogicalRange();
        if (!visibleRange) return null;

        const renderRays = this._rays.map(ray => {
            const y = this._series!.priceToCoordinate(ray.price);
            if (y === null) return null;

            let x = timeScale.timeToCoordinate(ray.time);
            if (x === null) {
                x = this._getClosestX(ray.time, timeScale);
            }

            return { x, y, label: ray.label } as RayPoint;
        }).filter((r): r is RayPoint => r !== null);

        return {
            rays: renderRays
        };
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
