import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Activity } from 'lucide-react';

// Hooks
import { useDatabase } from './hooks/useDatabase';
import { useSession } from './hooks/useSession';
import { useWorkspace } from './hooks/useWorkspace';
import { usePortfolio } from './hooks/usePortfolio';
import { useDrawings } from './hooks/useDrawings';
import { useTradeJournalSync } from './hooks/useTradeJournalSync';
import { useAccountStore } from './store/useAccountStore';
import { useMarketSimulator } from './hooks/useMarketSimulator';
import { useWorkspaceStore } from './store/useWorkspaceStore';

// Components
import { Sidebar } from './components/Sidebar';
import { SessionConfig } from './components/SessionConfig';
import { ChartWorkspace } from './components/ChartWorkspace';
import { PlaybackBar } from './components/PlaybackBar';
import { PlaybackManager } from './components/PlaybackManager';
import { useAccountPlaybackSync } from './hooks/useAccountPlaybackSync';
import { TimeAndSales } from './components/TimeAndSales';
import { ConnectionSetupCard } from './components/ConnectionSetupCard';
import { TradeDesk } from './components/tradeDesk/TradeDesk';

export default function App() {
  const { 
    tickers, 
    isLoading, 
    dbStatus, 
    isDbLoaded, 
    isStreamingConnected,
    serviceUrl,
    changeServiceUrl,
    resetServiceUrl
  } = useDatabase();

  const {
    selectedDate,
    setSelectedDate,
    sessionTicker,
    setSessionTicker,
    entryTime,
    setEntryTime,
    isSessionStarted,
    startSession,
    endSession,
    getUtcTimeFromEt
  } = useSession(tickers);

  const {
    layoutMode,
    setLayoutMode,
    maximizedId,
    toggleMaximize,
    panelSizes,
    activeGutter,
    groupTickers,
    chartGroups,
    workspaceRef,
    minStepMinutes,
    handlePointerDown,
    handlePointerMove,
    handlePointerEnd,
    handleTickerChange,
    handleGroupChange,
    handleTimeframeChange,
    handleSelectChart,
    selectedChartId
  } = useWorkspace();

  const activeChartTicker = useWorkspaceStore((state) => {
    const activeId = selectedChartId !== null && selectedChartId !== undefined ? String(selectedChartId) : (state.selectedId || '0');
    const group = state.groups[activeId] || 'none';
    if (group !== 'none' && state.groupTickers[group]) {
      return state.groupTickers[group];
    }
    const defaultTicker = (layoutMode === '4' && activeId === '3' && tickers.includes('SPY')) ? 'SPY' : sessionTicker;
    return state.tickers[activeId] || defaultTicker;
  });

  const currentActiveTicker = activeChartTicker || sessionTicker;
  const nextSymbol = useMemo(() => {
    if (!tickers || tickers.length === 0) return '';
    const currentIndex = tickers.indexOf(currentActiveTicker);
    let nextIndex = 0;
    if (currentIndex !== -1) {
      nextIndex = (currentIndex + 1) % tickers.length;
    }
    return tickers[nextIndex] || '';
  }, [tickers, currentActiveTicker]);

  const handleNextSymbol = useCallback(() => {
    if (!tickers || tickers.length === 0) return;
    const current = activeChartTicker || sessionTicker;
    const currentIndex = tickers.indexOf(current);
    let nextIndex = 0;
    if (currentIndex !== -1) {
      nextIndex = (currentIndex + 1) % tickers.length;
    }
    const next = tickers[nextIndex];
    if (!next) return;

    const chartIdToUpdate = selectedChartId !== null && selectedChartId !== undefined ? selectedChartId : 0;
    handleTickerChange(chartIdToUpdate, next);
    if (!isSessionStarted) {
      setSessionTicker(next);
    }
  }, [tickers, activeChartTicker, sessionTicker, selectedChartId, handleTickerChange, isSessionStarted, setSessionTicker]);

  const {
    totalRealized,
    totalUnrealized,
    handlePnLUpdate
  } = usePortfolio();

  const {
    drawings,
    handleUpdateDrawings
  } = useDrawings(selectedDate);

  // Finished practice trades are saved per session date.
  useTradeJournalSync(selectedDate);

  // Previous / next day: a new day starts a fresh simulated account (finished trades are already
  // in the journal). An open practice trade would be dropped, so that asks first.
  const handleChangeDay = React.useCallback((date: string) => {
    const open = useAccountStore.getState().state.positions.filter((p) => p.state !== 'CLOSED').length;
    if (open > 0 && !window.confirm(`You have ${open} open practice trade${open > 1 ? 's' : ''}. Moving to ${date} starts a fresh account and the open trade is not saved. Move anyway?`)) {
      return;
    }
    useAccountStore.getState().reset();
    setSelectedDate(date);
  }, [setSelectedDate]);

  const { handleResetToOpen } = useMarketSimulator(
    isSessionStarted,
    sessionTicker,
    selectedDate,
    entryTime,
    getUtcTimeFromEt
  );


  const [isTapeOpen, setIsTapeOpen] = useState(false);
  // The simulated trading desk: ticket, activity, timeline and settings (v6.0, SIM-UI-01..06).
  const [isDeskOpen, setIsDeskOpen] = useState(false);

  // Bars and the tick tape for the session are loaded together by useMarketSimulator above.

  // The account follows the chart. Without this the simulated clock never moves.
  useAccountPlaybackSync();

  return (
    <div className="app-container">
      <Sidebar 
        dbStatus={dbStatus}
        isDbLoaded={isDbLoaded}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        isSessionStarted={isSessionStarted}
        onEndSession={endSession}
        layoutMode={layoutMode}
        setLayoutMode={setLayoutMode}
        serviceUrl={serviceUrl}
        onUpdateServiceUrl={changeServiceUrl}
        onResetServiceUrl={resetServiceUrl}
      />

      <div className="main-content" style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative' }}>
            {isLoading ? (
              <main className="workspace" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                 <Activity className="animate-pulse" size={48} />
              </main>
            ) : !isDbLoaded ? (
              <main className="workspace" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                 <ConnectionSetupCard
                   currentUrl={serviceUrl}
                   dbStatus={dbStatus}
                   onConnect={changeServiceUrl}
                 />
              </main>
            ) : (
              <>
                <ChartWorkspace 
                  layoutMode={layoutMode}
                  maximizedId={maximizedId}
                  panelSizes={panelSizes}
                  activeGutter={activeGutter}
                  tickers={tickers}
                  sessionTicker={sessionTicker}
                  selectedDate={selectedDate}
                  isSessionStarted={isSessionStarted}
                  drawings={drawings}
                  chartGroups={chartGroups}
                  groupTickers={groupTickers}
                  workspaceRef={workspaceRef}
                  selectedChartId={selectedChartId}
                  onSelectChart={handleSelectChart}
                  onToggleMaximize={toggleMaximize}
                  onUpdateDrawings={handleUpdateDrawings}
                  onPnLUpdate={handlePnLUpdate}
                  onTickerChange={handleTickerChange}
                  onTimeframeChange={handleTimeframeChange}
                  onGroupChange={handleGroupChange}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerEnd={handlePointerEnd}
                />
                {!isSessionStarted && (
                  <div 
                    className="session-config-overlay"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: 'rgba(10, 14, 23, 0.75)',
                      backdropFilter: 'blur(3px)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      zIndex: 5000,
                    }}
                  >
                    <SessionConfig 
                      tickers={tickers}
                      sessionTicker={sessionTicker}
                      setSessionTicker={setSessionTicker}
                      selectedDate={selectedDate}
                      setSelectedDate={setSelectedDate}
                      entryTime={entryTime}
                      setEntryTime={setEntryTime}
                      onStartSession={startSession}
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {isDeskOpen && (
            <TradeDesk
              symbol={(activeChartTicker || sessionTicker || '').toUpperCase()}
              onClose={() => setIsDeskOpen(false)}
            />
          )}

          {/* Time & Sales Order Flow Drawer */}
          {isTapeOpen && (
            <TimeAndSales
              isOpen={isTapeOpen}
              onClose={() => setIsTapeOpen(false)}
              symbol={activeChartTicker || sessionTicker}
            />
          )}
        </div>

        <PlaybackBar
          totalRealized={totalRealized}
          totalUnrealized={totalUnrealized}
          isDbLoaded={isDbLoaded}
          sessionTicker={sessionTicker}
          onResetToOpen={handleResetToOpen}
          minStepMinutes={minStepMinutes}
          isTapeOpen={isTapeOpen}
          onToggleTape={() => setIsTapeOpen(!isTapeOpen)}
          onNextSymbol={handleNextSymbol}
          nextSymbol={nextSymbol}
          selectedDate={selectedDate}
          onChangeDate={handleChangeDay}
        />
        {/* Hidden while the tape is open: this button floats over the right-hand edge at z-index 4000,
            and the tape panel's header — including its close button — occupies exactly that corner at
            z-index 20. The overlap made the tape impossible to close with the mouse, which is how a
            browser found it: Playwright retried the click 173 times before giving up. */}
        {!isDeskOpen && !isTapeOpen && (
          <button
            type="button"
            onClick={() => setIsDeskOpen(true)}
            aria-label="Open the simulated trading desk"
            data-testid="open-trade-desk"
            style={{
              position: 'absolute',
              top: '8px',
              right: '8px',
              zIndex: 4000,
              background: '#111c33',
              color: '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '4px',
              padding: '4px 10px',
              fontSize: '11px',
              fontFamily: 'Inter, system-ui, sans-serif',
              cursor: 'pointer',
            }}
          >
            Trade desk
          </button>
        )}
        <PlaybackManager />
      </div>
    </div>
  );
}
