import React, { useRef } from 'react';
import { useChartData } from '../hooks/useChartData';
import { useChartLifecycle } from '../hooks/useChartLifecycle';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useTradeManager } from '../hooks/useTradeManager';
import { ChartHeader } from './ChartHeader';
import { ChartCanvas } from './ChartCanvas';
import { TradeControls } from './TradeControls';
import { DrawingStatus } from './DrawingStatus';
import { LevelLabelBar } from './LevelLabelBar';
import { useDayLevels } from '../hooks/chart/useDayLevels';
import { useIndicators } from '../hooks/chart/useIndicators';
import { useLevelCloseAlert } from '../hooks/chart/useLevelCloseAlert';
import type { TradeKeyAction } from '../hooks/useKeyboardShortcuts';
import type { DrawingSelection } from '../hooks/chart/useChartDrawings';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import type { ChartUnitProps, TickerDrawings } from '../types';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { parseInput } from '../lib/parsing';

/** Shared fallback: a fresh object per render would look like changed drawings. */
const NO_DRAWINGS: TickerDrawings = { rays: [], rects: [] };

export default function ChartUnit({ 
  id, 
  isSelected = false,
  onSelect,
  selectedDate,
  isReplayMode, 
  tickers, 
  initialTicker, 
  initialTf,
  initialEth,
  onToggleMaximize,
  isMaximized,
  allDrawings = {},
  onUpdateDrawings,
  onTimeframeChange,
  onPnLUpdate,
  groupColor = 'none',
  groupTicker,
  onGroupChange,
  onTickerChange,
  style = {}
}: ChartUnitProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const priceSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  const [showVP, setShowVP] = React.useState(false);
  const theme = useWorkspaceStore((state) => state.theme);
  const chartId = String(id);
  const showVwap = useWorkspaceStore((s) => s.vwapByChart[chartId] ?? s.showVwap);
  const setChartVwap = useWorkspaceStore((s) => s.setChartVwap);
  const showEma = useWorkspaceStore((s) => s.emaByChart[chartId] ?? s.showEma);
  const setChartEma = useWorkspaceStore((s) => s.setChartEma);

  // 1. Data management
  const data = useChartData({ 
    initialTicker, 
    initialTf, 
    initialEth, 
    selectedDate, 
    isReplayMode, 
    groupColor, 
    groupTicker, 
    tickers, 
    chartRef, 
    priceSeriesRef, 
    onTimeframeChange, 
    onTickerChange, 
    id 
  });

  // Unified Ticker Updater
  const handleTickerUpdate = React.useCallback((newTicker: string) => {
    if (onTickerChange) {
      onTickerChange(newTicker);
    }
  }, [onTickerChange]);

  // Unified Selection Updater (SYNC-01)
  // Update the workspace store directly so a click anywhere in this chart
  // focuses it — even if the parent doesn't wire `onSelect` — then notify the parent.
  const handleSelect = React.useCallback(() => {
    useWorkspaceStore.getState().setSelectedId(String(id));
    onSelect?.();
  }, [id, onSelect]);


  // Trade hotkeys are wired after the trade manager exists (below); this ref bridges the order.
  const tradeKeyRef = useRef<(action: TradeKeyAction) => void>(() => {});
  const [tradeMessage, setTradeMessage] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!tradeMessage) return;
    const t = setTimeout(() => setTradeMessage(null), 4000);
    return () => clearTimeout(t);
  }, [tradeMessage]);

  // 2. Keyboard & Drawing state
  const keyboard = useKeyboardShortcuts({ 
    chartContainerRef: cardRef, 
    chartRef,
    onUpdateDrawings, 
    ticker: data.ticker,
    setShowEth: data.setShowEth,
    isSelected,
    tickers,
    setTicker: handleTickerUpdate,
    onToggleMaximize,
    onTradeKey: (action) => tradeKeyRef.current(action),
  });

  // 2b. The ray or box being named (after you place one, or click one)
  const [selectedDrawing, setSelectedDrawing] = React.useState<DrawingSelection | null>(null);
  const tickerDrawings = allDrawings[data.ticker] || NO_DRAWINGS;
  const selectedItem = selectedDrawing
    ? (selectedDrawing.type === 'rays' ? tickerDrawings.rays : tickerDrawings.rects)[selectedDrawing.index]
    : undefined;
  React.useEffect(() => { setSelectedDrawing(null); }, [data.ticker]);
  const setSelectedLabel = React.useCallback((label: string | undefined) => {
    if (!selectedDrawing) return;
    const list = selectedDrawing.type === 'rays' ? tickerDrawings.rays : tickerDrawings.rects;
    const items = list.map((item: any, i: number) => {
      if (i !== selectedDrawing.index) return item;
      const { label: _old, ...rest } = item;
      return label ? { ...rest, label } : rest;
    });
    onUpdateDrawings(data.ticker, selectedDrawing.type, items);
  }, [selectedDrawing, tickerDrawings, onUpdateDrawings, data.ticker]);

  // 3. Trade badge ref (needed for chart lifecycle)
  const tradeBadgeRef = useRef<HTMLDivElement>(null);

  // 4. Chart lifecycle
  const chart = useChartLifecycle({ 
    chartContainerRef,
    ticker: data.ticker,
    timeframe: data.timeframe,
    showEth: data.showEth,
    showVP,
    theme,
    chartData: data.chartData,
    localMasterData: data.localMasterData,
    isReplayMode,
    isLoadingHistory: data.isLoadingHistory,
    pendingHistoryPrependRef: data.pendingHistoryPrependRef,
    isDrawingMode: keyboard.isDrawingMode,
    drawType: keyboard.drawType,
    rectAnchor: keyboard.rectAnchor,
    setRectAnchor: keyboard.setRectAnchor,
    ghostPoint: keyboard.ghostPoint,
    setGhostPoint: keyboard.setGhostPoint,
    drawings: tickerDrawings,
    onUpdateDrawings,
    onSelectDrawing: setSelectedDrawing,
    activeTrade: null, // handled inside trade manager and trade plugin directly
    tradeBadgeRef,
    chartRef,
    priceSeriesRef,
    onFocus: handleSelect,
  });

  // 4b. Yesterday's high, low, close and today's open
  useDayLevels({
    priceSeriesRef,
    isHydrated: chart.isHydrated,
    ticker: data.ticker,
    selectedDate,
  });

  useIndicators({ priceSeriesRef, isHydrated: chart.isHydrated, ticker: data.ticker, timeframe: data.timeframe, selectedDate, showVwap, showEma });

  // 4c. Pause the replay when a candle closes past one of your levels
  const pauseAtLevels = useWorkspaceStore((s) => s.pauseAtLevels);
  const levelAlert = useLevelCloseAlert({
    ticker: data.ticker,
    timeframe: data.timeframe,
    showEth: data.showEth,
    rays: tickerDrawings.rays,
    enabled: pauseAtLevels,
  });

  // 5. Trade management
  const trade = useTradeManager({ 
    chartContainerRef, 
    priceSeriesRef, 
    tradePluginRef: chart.tradePluginRef,
    ticker: data.ticker,
  });

  tradeKeyRef.current = (action: TradeKeyAction) => {
    if (action === 'breakeven') { setTradeMessage(trade.moveStopsToBreakeven().message); return; }
    if (action === 'closeAll') { setTradeMessage(trade.closeAllPositions().message); return; }
    if (action === 'flatten') { setTradeMessage(trade.flattenEverything().message); return; }
    const type = action === 'buy' || action === 'buyHalf' ? 'long' : 'short';
    const result = trade.placeOrderSized(type, action === 'buyHalf' || action === 'sellHalf' ? 0.5 : 1);
    setTradeMessage(result.ok ? `${type === 'long' ? 'Buy' : 'Sell'} ${result.size} ${trade.symbol} at market sent.` : result.error);
  };

  // Sync PnL to App with equality guard
  const lastPnLRef = useRef({ r: 0, u: 0 });
  React.useEffect(() => {
    if (lastPnLRef.current.r !== trade.realizedPnL || lastPnLRef.current.u !== trade.unrealizedPnL) {
      lastPnLRef.current = { r: trade.realizedPnL, u: trade.unrealizedPnL };
      onPnLUpdate(id, trade.realizedPnL, trade.unrealizedPnL);
    }
  }, [trade.realizedPnL, trade.unrealizedPnL, id, onPnLUpdate]);

  const currentPrice = data.chartData[data.chartData.length - 1]?.close ?? 0;

  const hasExplicitSize = style.width || style.height;
  const mergedStyle = { 
    ...style, 
    ...(!isMaximized ? { position: 'relative' as any } : {}), 
    ...(hasExplicitSize ? { flex: 'none' } : {}) 
  };

  const BORDER_COLORS: Record<string, string> = {
    red: '#ef5350',
    blue: '#42a5f5',
    green: '#26a69a',
    yellow: '#ffca28',
    purple: '#ab47bc',
    orange: '#ff9800',
  };

  return (
    <div 
      ref={cardRef}
      className={`chart-card ${isMaximized ? 'is-maximized' : ''} ${isSelected ? 'is-selected' : ''}`} 
      data-bars-count={data.chartData.length}
      data-ticker={data.ticker}
      data-first-bar-time={data.chartData[0]?.time}
      data-last-bar-time={data.chartData[data.chartData.length - 1]?.time}
      data-first-bar-open={data.chartData[0]?.open}
      data-last-bar-open={data.chartData[data.chartData.length - 1]?.open}
      data-last-bar-close={data.chartData[data.chartData.length - 1]?.close}
      style={{
        ...mergedStyle,
        borderTop: groupColor !== 'none' && BORDER_COLORS[groupColor] ? `3px solid ${BORDER_COLORS[groupColor]}` : undefined,
      }}
      onClick={handleSelect}
    >
      <ChartHeader 
        ticker={data.ticker}
        setTicker={data.setTicker}
        timeframe={data.timeframe}
        setTimeframe={data.setTimeframe}
        showEth={data.showEth}
        setShowEth={data.setShowEth}
        showVP={showVP}
        setShowVP={setShowVP}
        showVwap={showVwap}
        setShowVwap={(on) => setChartVwap(chartId, on)}
        showEma={showEma}
        setShowEma={(on) => setChartEma(chartId, on)}
        isDrawingMode={keyboard.isDrawingMode}
        setIsDrawingMode={keyboard.setIsDrawingMode}
        drawType={keyboard.drawType}
        setDrawType={keyboard.setDrawType}
        tickers={tickers}
        groupColor={groupColor}
        onGroupChange={onGroupChange}
        onTickerChange={handleTickerUpdate}
        onUpdateDrawings={onUpdateDrawings}
        isMaximized={isMaximized}
        onToggleMaximize={onToggleMaximize}
      />
      
      <div 
        className="chart-panes" 
        style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}
      >
        <ChartCanvas
          chartContainerRef={chartContainerRef}
          chartRef={chartRef}
          priceSeriesRef={priceSeriesRef}
          isDrawingMode={keyboard.isDrawingMode}
          isAtEnd={chart.isAtEnd}
          isViewModified={chart.isViewModified}
          scrollToRealTime={chart.scrollToRealTime}
          resetView={chart.resetView}
          activeTrade={trade.activeTrade}
          currentPrice={currentPrice}
          tradeBadgeRef={tradeBadgeRef}
          onBreakeven={() => setTradeMessage(trade.moveStopsToBreakeven().message)}
          onCloseTrade={() => {
            // Closes are engine commands addressed by POSITION id. There is no local
            // `setActiveTrade(null)` escape hatch any more: a badge cannot erase economic state.
            trade.closePosition();
          }}
          isHydrated={chart.isHydrated}
          theme={theme}
        />
        
        {/* Naming bar and messages, stacked below the BUY / SELL row so none of them overlap. */}
        <div style={{
          position: 'absolute', top: 42, left: 8, right: 8, zIndex: 12, pointerEvents: 'none',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
        }}>
          {selectedDrawing && selectedItem && (
            <LevelLabelBar
              kind={selectedDrawing.type}
              label={(selectedItem as any).label}
              onPick={setSelectedLabel}
              onClose={() => setSelectedDrawing(null)}
            />
          )}

          {levelAlert.hit && (
            <div
              data-testid="level-close-banner"
              onClick={(e) => { e.stopPropagation(); levelAlert.dismiss(); }}
              style={{
                background: 'rgba(255,152,0,0.95)', color: '#000', padding: '4px 12px',
                borderRadius: 4, fontSize: 12, fontWeight: 700, cursor: 'pointer', pointerEvents: 'auto',
              }}
              title="Click to hide"
            >
              Paused: {data.timeframe} candle closed {levelAlert.hit.direction} {levelAlert.hit.label ? `${levelAlert.hit.label} ` : 'level '}
              {levelAlert.hit.price.toFixed(2)} (close {levelAlert.hit.close.toFixed(2)})
            </div>
          )}

          {data.loadFailed && (
            <div
              data-testid="chart-load-error"
              role="alert"
              style={{
                display: 'flex', alignItems: 'center', gap: 8, pointerEvents: 'auto',
                background: 'rgba(20,20,20,0.92)', color: '#ffa726', border: '1px solid rgba(255,167,38,0.5)',
                padding: '4px 10px', borderRadius: 4, fontSize: 12,
              }}
            >
              Could not load {data.ticker} {data.timeframe} candles.
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); data.retryLoad(); }}
                style={{ background: '#ffa726', color: '#000', border: 'none', borderRadius: 4, padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
              >
                Try again
              </button>
            </div>
          )}
        </div>

        {tradeMessage && (
          <div data-testid="trade-hotkey-message" style={{ position: 'absolute', bottom: 40, left: '50%', transform: 'translateX(-50%)', background: 'rgba(20,20,20,0.92)', color: '#e0e0e0', border: '1px solid #444', padding: '4px 10px', borderRadius: 4, fontSize: 11, zIndex: 11, pointerEvents: 'none' }}>
            {tradeMessage}
          </div>
        )}

        <DrawingStatus 
          isDrawingMode={keyboard.isDrawingMode}
          drawType={keyboard.drawType}
          rectAnchor={keyboard.rectAnchor}
        />
        
        <TradeControls 
          tradeSize={trade.tradeSize}
          setTradeSize={trade.setTradeSize}
          placeOrder={trade.placeOrder}
          symbol={trade.symbol}
          isTradeable={trade.isTradeable}
        />
        
        {/* KEYBOARD ACTION MODAL */}
        {keyboard.keyboardAction.active && (
          <div className="keyboard-action-modal">
            <div className="modal-header">
              {keyboard.keyboardAction.type === 'timeframe' ? 'Change Interval' : 'Change Symbol'}
            </div>
            <form onSubmit={(e) => {
              e.preventDefault();
              const input = keyboard.keyboardAction.value.trim();
              if (!input) {
                keyboard.updateKeyboardAction({ active: false });
                return;
              }

              const result = parseInput(input);
              if (result.type === 'timeframe') {
                data.setTimeframe(result.value as any);
              } else {
                handleTickerUpdate(result.value);
              }

              keyboard.updateKeyboardAction({ active: false, value: '' });
            }}>
              <input
                ref={keyboard.keyboardInputRef}
                type="text"
                value={keyboard.keyboardAction.value}
                onChange={(e) => keyboard.updateKeyboardAction({ value: e.target.value.toUpperCase() })}
                onBlur={() => {
                  // Small delay to allow clicking the form/modal without immediate closure
                  setTimeout(() => {
                    if (document.activeElement !== keyboard.keyboardInputRef.current) {
                      keyboard.updateKeyboardAction({ active: false });
                    }
                  }, 100);
                }}
              />
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
