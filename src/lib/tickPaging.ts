import type { MarketTick } from '../types';
import { streamingClient } from './streamingClient';

/** Server-side clamp on one /api/ticks response (MAX_TICK_LIMIT in tick_lake_reader.py). */
export const TICK_PAGE_SIZE = 100000;

/**
 * Fetches every tick in [startTime, endTime] by paging `streamingClient.getTicks` with `offset`.
 *
 * One `getTicks` call is capped at 100,000 ticks, and a dense session overflows it: NVDA on
 * 2026-12-16 reaches the cap at 15:17 ET, so the old single-shot load ended that symbol's
 * replay 43 minutes before the close and the store auto-paused at "end of tape".
 * The backend orders by (timestamp, ingest_id), so offset pages are contiguous and stable.
 *
 * Rejects if any page fails (timeout / HTTP / network), so callers can report it instead of
 * treating a failed load as a day with no trading. A caller abort resolves with what was loaded.
 */
export async function fetchAllTicks(
  symbol: string,
  options: {
    startTime?: string;
    endTime?: string;
    pageSize?: number;
    maxPages?: number;
    signal?: AbortSignal;
  } = {}
): Promise<MarketTick[]> {
  const pageSize = options.pageSize ?? TICK_PAGE_SIZE;
  const maxPages = options.maxPages ?? 20;
  const pages: MarketTick[][] = [];
  for (let page = 0; page < maxPages; page++) {
    if (options.signal?.aborted) break;
    const chunk = await streamingClient.getTicks(symbol, {
      startTime: options.startTime,
      endTime: options.endTime,
      limit: pageSize,
      offset: page * pageSize,
      direction: 'asc',
      signal: options.signal,
      // A dense 100k-tick page from an external-drive lake can take a while; fail loudly
      // rather than silently replaying a day with no tape.
      timeoutMs: 30000,
      throwOnError: true,
    });
    pages.push(chunk || []);
    if (!chunk || chunk.length < pageSize) break;
    if (page === maxPages - 1) {
      console.warn(`[fetchAllTicks] ${symbol}: stopped at ${maxPages * pageSize} ticks; later ticks were not loaded.`);
    }
  }
  return pages.length === 1 ? pages[0] : pages.flat();
}
