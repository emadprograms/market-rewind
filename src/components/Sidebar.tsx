import React, { useCallback, useRef, useState } from 'react';
import { Activity, Database, Calendar as CalendarIcon, RotateCcw, Settings, Zap, ArrowLeftRight } from 'lucide-react';
import { ConnectionModal } from './ConnectionModal';
import { MainSettingsMenu } from './MainSettingsMenu';

interface SidebarProps {
  dbStatus: string;
  isDbLoaded: boolean;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  isSessionStarted: boolean;
  onEndSession: () => void;
  layoutMode: string;
  setLayoutMode: (mode: string) => void;
  serviceUrl?: string;
  onUpdateServiceUrl?: (url: string) => void;
  onResetServiceUrl?: () => void;
  isDeskOpen?: boolean;
  onToggleDesk?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  dbStatus,
  isDbLoaded,
  selectedDate,
  setSelectedDate,
  isSessionStarted,
  onEndSession,
  layoutMode,
  setLayoutMode,
  serviceUrl,
  onUpdateServiceUrl,
  onResetServiceUrl,
  isDeskOpen = false,
  onToggleDesk,
}) => {
  const [isConnectionModalOpen, setIsConnectionModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);

  return (
    <>
      <aside className="sidebar">
        <div className="logo" title="Market Rewind">
          <Activity size={24} color="var(--accent-green)" />
        </div>

        <button 
          type="button"
          className={`status-badge ${isDbLoaded ? 'status-online' : ''}`} 
          title={`${dbStatus}\nClick to configure DuckDB service connection`}
          onClick={() => setIsConnectionModalOpen(true)}
          style={{ 
            padding: '8px', 
            borderRadius: '50%', 
            border: 'none',
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center',
            backgroundColor: isDbLoaded ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
            color: isDbLoaded ? 'var(--accent-green)' : 'var(--accent-red)',
            cursor: 'pointer',
            transition: 'transform 0.15s, background-color 0.2s',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'scale(1.1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'scale(1)';
          }}
        >
          {isDbLoaded ? <Zap size={18} /> : <Database size={18} />}
        </button>

        <div style={{ position: 'relative', width: '24px', height: '24px', cursor: 'pointer' }} title="Target Date">
          <CalendarIcon size={20} style={{ position: 'absolute', top: 2, left: 2, color: 'var(--text-secondary)' }} />
          <input 
            type="date" 
            value={selectedDate} 
            onChange={(e) => setSelectedDate(e.target.value)} 
            disabled={!isSessionStarted} 
            style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }} 
          />
        </div>

        {isSessionStarted && (
          <button className="btn-icon" onClick={onEndSession} title="Reset Session">
            <RotateCcw size={18} color="var(--accent-red)" />
          </button>
        )}

        {/* It used to float over the right-hand chart, covering its Group menu and maximize button. */}
        {onToggleDesk && (
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleDesk}
            aria-pressed={isDeskOpen}
            aria-label={isDeskOpen ? 'Close the simulated trading desk' : 'Open the simulated trading desk'}
            title="Trade desk"
            data-testid="open-trade-desk"
            style={{ flexDirection: 'column', gap: '2px', fontSize: '9px', fontWeight: 700, color: isDeskOpen ? 'var(--accent-green)' : 'var(--text-secondary)' }}
          >
            <ArrowLeftRight size={18} />
            TRADE
          </button>
        )}

        <div style={{ flex: 1 }}></div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
          <button
            ref={settingsButtonRef}
            type="button"
            className="btn-icon"
            onClick={() => setIsSettingsOpen((open) => !open)}
            aria-expanded={isSettingsOpen}
            aria-label="Settings"
            title="Settings"
            data-testid="main-settings-button"
          >
            <Settings size={18} color={isSettingsOpen ? 'var(--accent-green)' : 'var(--text-secondary)'} />
          </button>
        </div>
      </aside>

      {isSettingsOpen && (
        <MainSettingsMenu
          buttonRef={settingsButtonRef}
          onClose={closeSettings}
          layoutMode={layoutMode}
          setLayoutMode={setLayoutMode}
        />
      )}

      <ConnectionModal
        isOpen={isConnectionModalOpen}
        onClose={() => setIsConnectionModalOpen(false)}
        currentUrl={serviceUrl || ''}
        isDbLoaded={isDbLoaded}
        dbStatus={dbStatus}
        onSave={(newUrl) => onUpdateServiceUrl?.(newUrl)}
        onReset={() => onResetServiceUrl?.()}
      />
    </>
  );
};
