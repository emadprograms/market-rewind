import React, { useEffect, useRef } from 'react';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

interface MainSettingsMenuProps {
  /** The sidebar button that opens the menu; pressing it is not a press outside. */
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  layoutMode: string;
  setLayoutMode: (mode: string) => void;
}

const LAYOUTS = [
  { id: '1', class: 'l1' },
  { id: '2v', class: 'l2v' },
  { id: '2h', class: 'l2h' },
  { id: '3', class: 'l3' },
  { id: '3b', class: 'l3b' },
  { id: '3l', class: 'l3l' },
  { id: '3r', class: 'l3r' },
  { id: '3h', class: 'l3h' },
  { id: '3v', class: 'l3v' },
  { id: '4', class: 'l4' }
];

/**
 * Settings for the whole app, opened from the bottom of the sidebar. What belongs to one chart
 * stays in that chart's own settings menu.
 */
export function MainSettingsMenu({ buttonRef, onClose, layoutMode, setLayoutMode }: MainSettingsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const pauseAtLevels = useWorkspaceStore((s) => s.pauseAtLevels);
  const setPauseAtLevels = useWorkspaceStore((s) => s.setPauseAtLevels);
  const showYesterdayLevels = useWorkspaceStore((s) => s.showYesterdayLevels);
  const setShowYesterdayLevels = useWorkspaceStore((s) => s.setShowYesterdayLevels);

  useEffect(() => {
    const handlePress = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener('mousedown', handlePress);
    return () => window.removeEventListener('mousedown', handlePress);
  }, [buttonRef, onClose]);

  return (
    <div
      ref={menuRef}
      className="dropdown-menu"
      data-testid="main-settings-menu"
      // Fixed and outside the sidebar, which clips what overflows it; above the playback bar (10000).
      style={{ position: 'fixed', top: 'auto', bottom: '12px', left: '56px', width: '232px', zIndex: 10001 }}
    >
      <div className="dropdown-section">
        <div className="dropdown-section-label">Settings</div>
        <SwitchRow
          testId="toggle-pause-at-levels"
          title="Pause when a candle closes past one of your levels"
          on={pauseAtLevels}
          onChange={setPauseAtLevels}
        >
          Pause at levels
        </SwitchRow>
        <SwitchRow
          testId="toggle-yesterday-levels"
          title="All charts. Yesterday's high, low and close."
          on={showYesterdayLevels}
          onChange={setShowYesterdayLevels}
        >
          Y High / Y Low / Y Close
        </SwitchRow>
      </div>

      <div className="dropdown-divider" />

      <div className="dropdown-section">
        <div className="dropdown-section-label">Chart layout</div>
        <div className="layout-selector" style={{ padding: '4px 12px 8px' }}>
          {LAYOUTS.map(l => (
            <div
              key={l.id}
              className={`layout-icon ${l.class} ${layoutMode === l.id ? 'active' : ''}`}
              onClick={() => setLayoutMode(l.id)}
              title={`Layout ${l.id.toUpperCase()}`}
            >
              {l.id === '1' && <div />}
              {l.id === '2v' && <><div/><div/></>}
              {l.id === '2h' && <><div/><div/></>}
              {l.id.startsWith('3') && <><div/><div/><div/></>}
              {l.id === '4' && <><div/><div/><div/><div/></>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SwitchRow({ testId, title, on, onChange, children }: {
  testId: string;
  title: string;
  on: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="switch"
      aria-checked={on}
      data-testid={testId}
      className={`dropdown-item ${on ? 'active' : ''}`}
      title={title}
      onClick={() => onChange(!on)}
    >
      <span>{children}</span>
      <div className={`switch-track ${on ? 'active' : ''}`} style={{ zoom: 0.8 }}>
        <div className="switch-thumb" />
      </div>
    </div>
  );
}
