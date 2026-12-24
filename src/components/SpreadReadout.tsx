import { usePlaybackStore } from '../store/usePlaybackStore';
import { formatSpread, quotedSpread } from '../lib/spread';

/**
 * The spread at the playhead for one symbol: a small grey number under the order size, quiet on
 * purpose. Renders only when the number shown changes.
 */
export function SpreadReadout({ ticker }: { ticker: string }) {
  const symbol = ticker.toUpperCase();
  const text = usePlaybackStore((state) => formatSpread(quotedSpread(
    state.latestTickBySymbol[symbol] ?? (state.currentTick?.symbol?.toUpperCase() === symbol ? state.currentTick : null),
  )));
  return (
    <span className="chart-spread" data-testid="chart-spread" title="Spread: ask minus bid at the replay time. A dash means there is no quote.">
      {text}
    </span>
  );
}
