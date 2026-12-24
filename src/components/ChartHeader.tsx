import React, { useState, useRef, useEffect } from 'react';
import { Maximize2, Minimize2, Search, ChevronDown, Clock, Minus, Square, Trash2, Settings } from 'lucide-react';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { EMA_LINES, VWAP_COLOR } from '../lib/IndicatorPlugin';
import { BORDER_COLORS, DrawType, GroupColor, Timeframe } from '../types';

interface ChartHeaderProps {
  ticker: string;
  setTicker: (t: string) => void;
  timeframe: Timeframe;
  setTimeframe: (tf: Timeframe) => void;
  showEth: boolean;
  setShowEth: (v: boolean) => void;
  showVP: boolean;
  setShowVP: (v: boolean) => void;
  isDrawingMode: boolean;
  setIsDrawingMode: (v: boolean) => void;
  drawType: DrawType;
  setDrawType: (t: DrawType) => void;
  tickers: string[];
  groupColor: GroupColor;
  onGroupChange?: (color: GroupColor) => void;
  onTickerChange?: (ticker: string) => void;
  onUpdateDrawings: (ticker: string, type: 'rays' | 'rects', items: []) => void;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onSelect?: () => void;
}

export function ChartHeader({
  ticker, setTicker, timeframe, setTimeframe, showEth, setShowEth, showVP, setShowVP,
  isDrawingMode, setIsDrawingMode, drawType, setDrawType, tickers, groupColor,
  onGroupChange, onTickerChange, onUpdateDrawings, isMaximized, onToggleMaximize,
  onSelect
}: ChartHeaderProps) {
  const [isTickerOpen, setIsTickerOpen] = useState(false);
  const [isTfOpen, setIsTfOpen] = useState(false);
  const [isGroupOpen, setIsGroupOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [tickerSearch, setTickerSearch] = useState('');
  const showVwap = useWorkspaceStore((s) => s.showVwap);
  const setShowVwap = useWorkspaceStore((s) => s.setShowVwap);
  const showEma = useWorkspaceStore((s) => s.showEma);
  const setShowEma = useWorkspaceStore((s) => s.setShowEma);

  const tickerRef = useRef<HTMLDivElement>(null);
  const tfRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (tickerRef.current && !tickerRef.current.contains(target)) setIsTickerOpen(false);
      if (tfRef.current && !tfRef.current.contains(target)) setIsTfOpen(false);
      if (groupRef.current && !groupRef.current.contains(target)) setIsGroupOpen(false);
      if (settingsRef.current && !settingsRef.current.contains(target)) setIsSettingsOpen(false);
    };
    window.addEventListener('mousedown', handleClick);
    return () => window.removeEventListener('mousedown', handleClick);
  }, []);

  const filteredTickers = tickers.filter(t => t.toLowerCase().includes(tickerSearch.toLowerCase()));

  const GROUP_RGB: Record<Exclude<GroupColor, 'none'>, string> = {
    red: '239, 83, 80',
    blue: '66, 165, 245',
    green: '38, 166, 154',
    yellow: '255, 202, 40'
  };

  return (
    <div className="chart-header" onClick={() => onSelect?.()}>
      <div className="chart-controls">

        {/* ZONE A: PRIMARY CONTROLS */}
        <div className="custom-dropdown-container" ref={tickerRef}>
          <div
            className={`custom-select ${isTickerOpen ? 'active' : ''}`}
            onClick={() => {
              setIsTickerOpen(!isTickerOpen);
            }}
          >
            <Search size={14} className="text-secondary" />
            <span style={{ fontWeight: '700' }}>{ticker}</span>
            <ChevronDown size={14} className="text-secondary" />
          </div>

          {isTickerOpen && (
            <div className="dropdown-menu">
              <div className="dropdown-search">
                <input
                  autoFocus
                  placeholder="Search symbols..."
                  value={tickerSearch}
                  onChange={(e) => setTickerSearch(e.target.value)}
                />
              </div>
              <div className="dropdown-items">
                {filteredTickers.map(t => (
                  <div
                    key={t}
                    className={`dropdown-item ${t === ticker ? 'selected' : ''}`}
                    onClick={() => {
                      setTicker(t);
                      if (onTickerChange) {
                        onTickerChange(t);
                      }
                      setIsTickerOpen(false);
                      setTickerSearch('');
                    }}
                  >
                    {t}
                  </div>
                ))}
                {filteredTickers.length === 0 && <div className="dropdown-item" style={{ opacity: 0.5 }}>No results</div>}
              </div>
            </div>
          )}
        </div>

        <div className="custom-dropdown-container" ref={tfRef}>
          <div
            className={`custom-select ${isTfOpen ? 'active' : ''}`}
            onClick={() => {
              setIsTfOpen(!isTfOpen);
            }}
          >
            <Clock size={14} className="text-secondary" />
            <span>{timeframe.replace('min', 'm')}</span>
            <ChevronDown size={14} className="text-secondary" />
          </div>

          {isTfOpen && (
            <div className="dropdown-menu" style={{ minWidth: '120px' }}>
              <div className="dropdown-items">
                <div style={{ padding: '4px 8px', fontSize: '9px', fontWeight: 700, color: '#2962ff', letterSpacing: '0.05em' }}>
                  STREAMING / TICKS
                </div>
                {(['1s', '5s', '15s', '30s'] as Timeframe[]).map(tf => (
                  <div
                    key={tf}
                    className={`dropdown-item ${tf === timeframe ? 'selected' : ''}`}
                    onClick={() => {
                      setTimeframe(tf);
                      setIsTfOpen(false);
                    }}
                  >
                    ⚡ {tf}
                  </div>
                ))}
                <div style={{ padding: '4px 8px', fontSize: '9px', fontWeight: 700, color: '#787b86', letterSpacing: '0.05em', borderTop: '1px solid #2a2e39', marginTop: '4px' }}>
                  CANDLES
                </div>
                {(['1min', '5min', '15min', '30min', '1H', '1D'] as Timeframe[]).map(tf => (
                  <div
                    key={tf}
                    className={`dropdown-item ${tf === timeframe ? 'selected' : ''}`}
                    onClick={() => {
                      setTimeframe(tf);
                      setIsTfOpen(false);
                    }}
                  >
                    {tf.replace('min', 'm')}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Quick Timeframe Pills */}
        <div style={{ display: 'flex', gap: '2px', alignItems: 'center' }}>
          {(['1s', '5s', '1min', '5min'] as Timeframe[]).map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              style={{
                background: tf === timeframe ? '#2962ff' : 'transparent',
                color: tf === timeframe ? '#ffffff' : '#787b86',
                border: 'none',
                borderRadius: '3px',
                padding: '2px 5px',
                fontSize: '10px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              title={`Switch to ${tf}`}
            >
              {tf.replace('min', 'm')}
            </button>
          ))}
        </div>

        {/* ZONE B: SETTINGS DROPDOWN (ICON ONLY) */}
        <div className="custom-dropdown-container" ref={settingsRef}>
          <div
            className={`custom-select icon-only ${isSettingsOpen ? 'active' : ''} ${isDrawingMode ? 'active-drawing' : ''}`}
            onClick={() => {
              setIsSettingsOpen(!isSettingsOpen);
            }}
            title="Settings & Tools"
          >
            <Settings size={16} className={isSettingsOpen || isDrawingMode ? 'text-primary' : 'text-secondary'} />
            <ChevronDown size={12} className="text-secondary" style={{ marginLeft: '-2px' }} />
          </div>

          {isSettingsOpen && (
            <div className="dropdown-menu" style={{ minWidth: '200px' }}>
              <div className="dropdown-section">
                <div className="dropdown-section-label">Analysis</div>
                <div
                  className={`dropdown-item ${showEth ? 'active' : ''}`}
                  onClick={() => {
                    setShowEth(!showEth);
                    setIsSettingsOpen(false);
                  }}
                >
                  <span>Extended Hours (ETH)</span>
                  <div className={`switch-track ${showEth ? 'active' : ''}`} style={{ zoom: 0.8 }}>
                    <div className="switch-thumb" />
                  </div>
                </div>
                <div
                  className={`dropdown-item ${showVP ? 'active' : ''}`}
                  onClick={() => {
                    setShowVP(!showVP);
                    setIsSettingsOpen(false);
                  }}
                >
                  <span>Volume Profile (VP)</span>
                  <div className={`switch-track ${showVP ? 'active' : ''}`} style={{ zoom: 0.8 }}>
                    <div className="switch-thumb" />
                  </div>
                </div>
                <div
                  data-testid="toggle-vwap"
                  className={`dropdown-item ${showVwap ? 'active' : ''}`}
                  title="All charts. From 09:30, weighted by price updates: the data has no share volume, so it differs from an exchange VWAP. Not drawn on 1D."
                  onClick={() => {
                    setShowVwap(!showVwap);
                    setIsSettingsOpen(false);
                  }}
                >
                  <span style={{ color: VWAP_COLOR }}>VWAP</span>
                  <div className={`switch-track ${showVwap ? 'active' : ''}`} style={{ zoom: 0.8 }}>
                    <div className="switch-thumb" />
                  </div>
                </div>
                <div
                  data-testid="toggle-ema"
                  className={`dropdown-item ${showEma ? 'active' : ''}`}
                  title="All charts. Exponential averages of the candles shown on each chart."
                  onClick={() => {
                    setShowEma(!showEma);
                    setIsSettingsOpen(false);
                  }}
                >
                  <span>EMA {EMA_LINES.map((l, i) => <React.Fragment key={l.period}>{i > 0 && ' / '}<span style={{ color: l.color }}>{l.period}</span></React.Fragment>)}</span>
                  <div className={`switch-track ${showEma ? 'active' : ''}`} style={{ zoom: 0.8 }}>
                    <div className="switch-thumb" />
                  </div>
                </div>
              </div>

              <div className="dropdown-divider" />

              <div className="dropdown-section">
                <div className="dropdown-section-label">Tools</div>
                <div
                  className={`dropdown-item ${isDrawingMode && drawType === 'ray' ? 'active' : ''}`}
                  onClick={() => {
                    if (isDrawingMode && drawType === 'ray') {
                      setIsDrawingMode(false);
                    } else {
                      setIsDrawingMode(true);
                      setDrawType('ray');
                    }
                    setIsSettingsOpen(false);
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Minus size={14} />
                    <span>Horizontal Ray</span>
                  </div>
                  <span className="shortcut-hint">Alt+J</span>
                </div>
                <div
                  className={`dropdown-item ${isDrawingMode && drawType === 'rect' ? 'active' : ''}`}
                  onClick={() => {
                    if (isDrawingMode && drawType === 'rect') {
                      setIsDrawingMode(false);
                    } else {
                      setIsDrawingMode(true);
                      setDrawType('rect');
                    }
                    setIsSettingsOpen(false);
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Square size={12} />
                    <span>Rectangle</span>
                  </div>
                  <span className="shortcut-hint">Alt+Shift+R</span>
                </div>
              </div>

              <div className="dropdown-divider" />

              <div className="dropdown-section">
                <div
                  className="dropdown-item danger"
                  onClick={() => {
                    if (window.confirm('Clear all drawings for ' + ticker + '?')) {
                      onUpdateDrawings(ticker, 'rays', []);
                      onUpdateDrawings(ticker, 'rects', []);
                      setIsSettingsOpen(false);
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Trash2 size={14} />
                    <span>Clear All Drawings</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ZONE C: WINDOW & ACTION CONTROLS */}
      <div className="chart-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* REFACTORED GROUP PICKER (DROPDOWN) - MOVED TO RIGHT */}
        <div className="custom-dropdown-container" ref={groupRef}>
          <div
            className={`custom-select ${isGroupOpen ? 'active' : ''} ${groupColor !== 'none' ? 'group-active' : ''}`}
            onClick={() => {
              setIsGroupOpen(!isGroupOpen);
            }}
            style={{
              // @ts-ignore
              '--group-color': groupColor !== 'none' ? BORDER_COLORS[groupColor] : 'transparent',
              // @ts-ignore
              '--group-rgb': groupColor !== 'none' ? GROUP_RGB[groupColor] : '0,0,0'
            }}
          >
            <div
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: groupColor !== 'none' ? BORDER_COLORS[groupColor] : '#555'
              }}
            />
            <span style={{ fontWeight: '600' }}>Group</span>
            <ChevronDown size={14} className="text-secondary" />
          </div>

          {isGroupOpen && (
            <div className="dropdown-menu" style={{ minWidth: '120px', left: 'auto', right: 0 }}>
              <div className="dropdown-items">
                {(['red', 'blue', 'green', 'yellow', 'none'] as GroupColor[]).map(color => (
                  <div
                    key={color}
                    className={`dropdown-item ${color === groupColor ? 'selected' : ''}`}
                    onClick={() => {
                      onGroupChange && onGroupChange(color);
                      setIsGroupOpen(false);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '10px',
                          height: '10px',
                          borderRadius: '50%',
                          backgroundColor: color === 'none' ? '#555' : BORDER_COLORS[color as Exclude<GroupColor, 'none'>]
                        }}
                      />
                      <span>{color.charAt(0).toUpperCase() + color.slice(1)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <button className="btn-icon" onClick={onToggleMaximize} title={isMaximized ? "Minimize" : "Maximize"}>
          {isMaximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
    </div>


  );
}
