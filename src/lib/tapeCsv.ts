import type { MarketTick } from '../types';
import { isoToMs } from '../store/usePlaybackStore';
import { formatDate } from './dateFormat';

/** CSV of tape rows. Times are New York time with milliseconds; volume is 1 per price update. */
export function tapeCsv(ticks: readonly MarketTick[]): string {
  const lines = ticks.map((t) => {
    const ms = isoToMs(t.time);
    const clock = formatDate(ms, 'en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const day = formatDate(ms, 'en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
    return [day, `${clock}.${String(ms % 1000).padStart(3, '0')}`, t.symbol ?? '', t.price, t.bid ?? '', t.ask ?? '', t.volume ?? ''].join(',');
  });
  return ['Date,Time (ET),Symbol,Price,Bid,Ask,Volume', ...lines].join('\n') + '\n';
}
