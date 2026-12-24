import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ISeriesApi } from 'lightweight-charts';
import type { ActiveTrade, MarketTick, TradeType } from '../types';
import type { TradePlugin } from '../lib/TradePlugin';
import { usePlaybackStore } from '../store/usePlaybackStore';
import { useAccountStore } from '../store/useAccountStore';
import { quotesFromTicks } from '../lib/orderSimulator/playbackBridge';
import { BTCUSD_RULES, TRADEABLE_INSTRUMENTS, createInstrumentRegistry } from '../lib/orderSimulator/profiles';
import type { InstrumentRules } from '../lib/orderSimulator/types';

/**
 * Backwards-compatible trade view over the shared account.
 *
 * This hook used to OWN the trade: it held an `ActiveTrade` in component state, averaged entries
 * when a second order arrived, flipped on a larger opposite order, and reported its own PnL up to
 * the parent by chart id. That design is what SIM-ACCOUNT-01..03 forbid — two charts on one symbol
 * produced two trades and a doubled portfolio total, and a remount silently zeroed a contribution.
 *
 * It is now a thin VIEW. It reads positions from the one account and issues commands to it; it keeps
 * no economic state of its own. Everything it reports is a projection, so mounting, unmounting or
 * duplicating a chart cannot change a single number.
 */

/** The most recent open position on a symbol, or undefined. Indexing, not `.at(-1)`: the project's
 * TypeScript lib target predates Array.prototype.at. */
export function mostRecentOpenPosition<T extends { symbol: string; state: string; openSize: number }>(
  positions: readonly T[],
  symbol: string,
): T | undefined {
  const wanted = symbol.toUpperCase();
  const matching = positions.filter((p) => p.symbol.toUpperCase() === wanted && p.state === 'OPEN' && p.openSize > 0);
  return matching[matching.length - 1];
}

/** Tick arrays already registered as quote tapes, per account session object and symbol. */
const registeredTapes = new WeakMap<object, Map<string, readonly MarketTick[]>>();

export function getAskPrice(tick: MarketTick | null | undefined, fallbackPrice: number): number {
  if (tick && tick.ask != null && Number(tick.ask) > 0) {
    return Number(tick.ask);
  }
  if (tick && tick.price != null && Number(tick.price) > 0) {
    return Number((Number(tick.price) + 0.01).toFixed(2));
  }
  return fallbackPrice;
}

export function getBidPrice(tick: MarketTick | null | undefined, fallbackPrice: number): number {
  if (tick && tick.bid != null && Number(tick.bid) > 0) {
    return Number(tick.bid);
  }
  if (tick && tick.price != null && Number(tick.price) > 0) {
    return Number((Number(tick.price) - 0.01).toFixed(2));
  }
  return fallbackPrice;
}

interface UseTradeManagerParams {
  chartContainerRef?: React.RefObject<HTMLDivElement | null>;
  priceSeriesRef?: React.MutableRefObject<ISeriesApi<'Candlestick'> | null>;
  tradePluginRef?: React.MutableRefObject<TradePlugin | null>;
  ticker?: string;
  /** Kept for call-site compatibility. The account owns PnL now, so this is only a notification. */
  onAccountChange?: () => void;
}

export function useTradeManager({
  ticker,
  onAccountChange,
}: UseTradeManagerParams) {
  const symbol = (ticker ?? BTCUSD_RULES.symbol).toUpperCase();

  const [tradeSize, setTradeSize] = useState(1);
  const [dragTarget, setDragTarget] = useState<'sl' | 'tp' | null>(null);
  const tradeBadgeRef = useRef<HTMLDivElement>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  // -- reads from the one account ------------------------------------------
  // Subscribe to the entity revision, not the whole state: the account publishes on every quote
  // crossed (nearly every frame at 25x), and selecting `state` re-rendered every ChartUnit each time
  // although positions and orders had not changed. They are read fresh whenever the revision moves.
  const entityRevision = useAccountStore((s) => s.entityRevision);
  const accountState = useMemo(
    () => useAccountStore.getState().state,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityRevision],
  );
  const totals = useAccountStore((s) => s.totals);
  const instruments = useAccountStore((s) => s.session);

  // -- keep the account's tape for this symbol aligned with the playhead ----
  const bufferedTicks = usePlaybackStore((s) => s.bufferedTicks);
  const ticksBySymbol = usePlaybackStore((s) => s.ticksBySymbol);

  const rulesFor = useMemo(() => {
    try {
      return createInstrumentRegistry(TRADEABLE_INSTRUMENTS);
    } catch {
      return null;
    }
  }, []);

  /**
   * Whether the simulated account has rules for this chart's instrument.
   *
   * These controls used to render as if every chart were tradeable. Clicking BUY on an instrument with
   * no rules produced no order, no position and no message: `placeOrder` set `lastError`, and nothing
   * rendered it. The buttons now report the situation instead of accepting a click they cannot honour.
   */
  const isTradeable = useMemo(() => {
    if (!rulesFor) return false;
    try {
      rulesFor(symbol);
      return true;
    } catch {
      return false;
    }
  }, [rulesFor, symbol]);

  useEffect(() => {
    if (!rulesFor) return;
    let rules: InstrumentRules;
    try {
      rules = rulesFor(symbol);
    } catch {
      return; // an unconfigured symbol is never given invented rules
    }
    const ticks =
      ticksBySymbol[symbol] ?? (bufferedTicks.some((t) => t.symbol?.toUpperCase() === symbol) ? bufferedTicks : []);
    if (ticks.length === 0) return;
    // Every chart on a symbol runs this effect. Converting and registering the same tape once per
    // chart (4x for a 4-chart layout on one ticker) is skipped when this account session already
    // holds exactly this tick array for the symbol.
    const account = useAccountStore.getState();
    let bySymbol = registeredTapes.get(account.session);
    if (!bySymbol) {
      bySymbol = new Map();
      registeredTapes.set(account.session, bySymbol);
    }
    if (bySymbol.get(symbol) === ticks) return;
    bySymbol.set(symbol, ticks);
    account.registerTape(symbol, quotesFromTicks(ticks, symbol, rules));
  }, [bufferedTicks, ticksBySymbol, symbol, rulesFor]);

  // (No per-tick subscription here: this hook runs in every ChartUnit, and subscribing to the
  // latest tick re-rendered each chart on every tick only to compute a bid/ask nothing displayed.
  // Use getAskPrice/getBidPrice with the store's tick where a price is actually needed.)

  /**
   * The most recent open position on this symbol, in the legacy shape.
   *
   * Read-only: this exists so the badge and controls keep rendering. It is NOT the source of truth,
   * and an opposite order opens another position rather than modifying this one.
   */
  const activeTrade: ActiveTrade | null = useMemo(() => {
    const open = accountState.positions.filter(
      (p) => p.symbol.toUpperCase() === symbol && p.state === 'OPEN' && p.openSize > 0,
    );
    const position = open[open.length - 1];
    if (!position) return null;
    const stop = accountState.orders.find((o) => o.orderId === position.slOrderId);
    const take = accountState.orders.find((o) => o.orderId === position.tpOrderId);
    return {
      type: (position.direction === 'LONG' ? 'long' : 'short') as TradeType,
      entryPrice: position.entryPrice,
      slPrice: stop?.level ?? 0,
      tpPrice: take?.level ?? 0,
      size: position.openSize,
      entryTime: String(position.entryReplayMs),
    };
  }, [accountState, symbol]);

  /** Every open position on this symbol, for callers that need more than the latest. */
  const openPositions = useMemo(
    () => accountState.positions.filter((p) => p.symbol.toUpperCase() === symbol && p.state === 'OPEN' && p.openSize > 0),
    [accountState, symbol],
  );

  const realizedPnL = totals.realizedPnl;
  const unrealizedPnL = totals.unrealizedPnl;

  // -- commands -------------------------------------------------------------
  const placeOrder = useCallback(
    (type: TradeType) => {
      const side = type === 'long' ? 'BUY' : 'SELL';
      const result = useAccountStore.getState().openPosition({
        symbol,
        side,
        type: 'MARKET',
        size: tradeSize,
        // Attachments are OFF by default (SIM-ACCOUNT-03): a plain entry is unprotected.
      });
      setLastError(result.error);
      if (result.ok) onAccountChange?.();
      return result;
    },
    [symbol, tradeSize, onAccountChange],
  );

  const closePosition = useCallback(
    (positionId?: string) => {
      // Read the LIVE store rather than the render closure: two commands issued in the same tick
      // would otherwise both act on the state as it was rendered, and the second would address an
      // id that has already changed.
      const live = useAccountStore.getState().state.positions.filter(
        (p) => p.symbol.toUpperCase() === symbol && p.state === 'OPEN' && p.openSize > 0,
      );
      const target = positionId ?? live[live.length - 1]?.positionId;
      if (!target) {
        setLastError('There is no open position to close.');
        return { ok: false, error: 'There is no open position to close.' };
      }
      // Closes target a POSITION id — the pilot's failed cleanup is the reason this is not an order id.
      const result = useAccountStore.getState().closePosition(target as never);
      setLastError(result.error);
      if (result.ok) onAccountChange?.();
      return result;
    },
    [symbol, onAccountChange],
  );

  /**
   * Hotkeys: a market order at the chart's size or half of it (rounded down to the size step,
   * never below the minimum).
   */
  const placeOrderSized = useCallback(
    (type: TradeType, fraction: 1 | 0.5) => {
      let size = tradeSize;
      if (fraction !== 1) {
        let inc = 1;
        let min = 1;
        try {
          const rules = rulesFor ? rulesFor(symbol) : null;
          if (rules) { inc = rules.sizeIncrement; min = rules.minSize; }
        } catch { /* untradeable: openPosition refuses it with its own message */ }
        size = Math.max(min, Math.floor((tradeSize * fraction) / inc + 1e-9) * inc);
        size = Math.round(size * 1e6) / 1e6;
      }
      const result = useAccountStore.getState().openPosition({ symbol, side: type === 'long' ? 'BUY' : 'SELL', type: 'MARKET', size });
      setLastError(result.error);
      if (result.ok) onAccountChange?.();
      return { ...result, size };
    },
    [symbol, tradeSize, rulesFor, onAccountChange],
  );

  /**
   * Stop to breakeven, like the terminal: moves the stop loss of this chart's open positions (or one
   * position) to its entry price. Only once the price the stop is hit on (bid for a buy, ask for a
   * sell) is past the entry; a stop already at the entry or better is left alone. The take profit stays.
   */
  const moveStopsToBreakeven = useCallback(
    (positionId?: string): { moved: number; message: string } => {
      const live = useAccountStore.getState().state;
      const open = live.positions.filter(
        (p) => p.symbol.toUpperCase() === symbol && p.state === 'OPEN' && p.openSize > 0 && (!positionId || p.positionId === positionId),
      );
      if (open.length === 0) return { moved: 0, message: 'No open position to move to breakeven.' };
      const quote = live.lastQuoteBySymbol?.[symbol];
      let moved = 0;
      let notYet = 0;
      let already = 0;
      for (const p of open) {
        const isLong = p.direction === 'LONG';
        const hitPrice = quote ? (isLong ? quote.bid : quote.ask) : null;
        if (hitPrice === null || (isLong ? hitPrice <= p.entryPrice : hitPrice >= p.entryPrice)) { notYet++; continue; }
        const sl = p.slOrderId ? live.orders.find((o) => o.orderId === p.slOrderId) : undefined;
        if (sl && sl.level !== null && (isLong ? sl.level >= p.entryPrice : sl.level <= p.entryPrice)) { already++; continue; }
        useAccountStore.getState().protect(p.positionId, { stopLoss: p.entryPrice });
        moved++;
      }
      if (moved > 0) onAccountChange?.();
      const parts: string[] = [];
      if (moved > 0) parts.push(`Stop moved to entry on ${moved} position${moved > 1 ? 's' : ''}.`);
      if (notYet > 0) parts.push(`Price isn't past the entry yet on ${notYet}, so its stop stays.`);
      if (already > 0) parts.push(`${already} already had its stop at the entry or better.`);
      return { moved, message: parts.join(' ') };
    },
    [symbol, onAccountChange],
  );

  /** Close every open practice position, on every stock. */
  const closeAllPositions = useCallback((): { closed: number; message: string } => {
    const open = useAccountStore.getState().state.positions.filter((p) => p.state === 'OPEN' && p.openSize > 0);
    if (open.length === 0) return { closed: 0, message: 'No open positions to close.' };
    let closed = 0;
    for (const p of open) {
      if (useAccountStore.getState().closePosition(p.positionId).ok) closed++;
    }
    if (closed > 0) onAccountChange?.();
    return { closed, message: `Closing ${closed} position${closed === 1 ? '' : 's'}.` };
  }, [onAccountChange]);

  /**
   * Close every open position and cancel every resting entry order, on every stock. An order that
   * is already filling cannot be cancelled, so the message says it may still open a position.
   */
  const flattenEverything = useCallback((): { closed: number; cancelled: number; message: string } => {
    const { state, cancelOrder } = useAccountStore.getState();
    const entries = state.orders.filter((o) => o.purpose === 'ENTRY');
    const resting = entries.filter((o) => o.type !== 'MARKET' && ['SUBMITTED', 'ACCEPTED', 'WORKING'].includes(o.state));
    const filling = entries.filter((o) => o.state === 'TRIGGERED' || (o.type === 'MARKET' && ['SUBMITTED', 'ACCEPTED', 'WORKING'].includes(o.state))).length;
    const cancelled = resting.filter((o) => cancelOrder(o.orderId).ok).length;
    const hasOpen = state.positions.some((p) => p.state === 'OPEN' && p.openSize > 0);
    const close = hasOpen ? closeAllPositions() : { closed: 0, message: '' };
    if (cancelled > 0) onAccountChange?.();
    const parts = [
      close.message,
      cancelled > 0 ? `Cancelling ${cancelled} resting order${cancelled === 1 ? '' : 's'}.` : '',
      filling > 0 ? `${filling} order${filling === 1 ? ' is' : 's are'} already filling and may still open a position.` : '',
    ].filter(Boolean);
    return { closed: close.closed, cancelled, message: parts.join(' ') || 'No open positions or resting orders.' };
  }, [closeAllPositions, onAccountChange]);

  /** Drag-to-amend: route a moved stop or target through an engine amendment. */
  const amendProtection = useCallback(
    (kind: 'sl' | 'tp', level: number) => {
      // BUGFIX: this read the order from the render closure, so a stop attached earlier in the SAME
      // tick was still invisible and the amendment was refused with "no stop-loss". Commands now
      // read the store at the moment they run.
      const live = useAccountStore.getState().state;
      const livePositions = live.positions.filter(
        (p) => p.symbol.toUpperCase() === symbol && p.state === 'OPEN' && p.openSize > 0,
      );
      const position = livePositions[livePositions.length - 1];
      if (!position) return { ok: false, error: 'No open position to amend.' };
      const order = live.orders.find(
        (o) => o.orderId === (kind === 'sl' ? position.slOrderId : position.tpOrderId),
      );
      if (!order) return { ok: false, error: `This position has no ${kind === 'sl' ? 'stop-loss' : 'take-profit'}.` };
      const result = useAccountStore.getState().amendOrder(order.orderId, order.version, level);
      setLastError(result.error);
      if (result.ok) onAccountChange?.();
      return result;
    },
    [symbol, onAccountChange],
  );

  return {
    // legacy view surface
    symbol,
    activeTrade,
    realizedPnL,
    unrealizedPnL,
    tradeSize,
    setTradeSize,
    dragTarget,
    setDragTarget,
    tradeBadgeRef,
    placeOrder,
    placeOrderSized,
    moveStopsToBreakeven,
    closeAllPositions,
    flattenEverything,
    // new, identity-addressed surface
    openPositions,
    closePosition,
    amendProtection,
    lastError,
    /** False when the simulated account has no rules for this chart's instrument. */
    isTradeable,
    /** Kept so existing call sites compile; the badge no longer owns a PnL. */
    instrumentSession: instruments,
  };
}
