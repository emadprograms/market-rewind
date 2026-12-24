import React, { useRef, useState } from 'react';

/** Your level names. Picking one names the ray or box you clicked. */
export const LEVEL_LABELS = ['OP', 'CPI', 'CZI', 'MAG', 'Zone'] as const;

interface LevelLabelBarProps {
  kind: 'rays' | 'rects';
  label?: string;
  onPick: (label: string | undefined) => void;
  onClose: () => void;
}

/**
 * A small bar over the chart that names the selected ray or box.
 * Shown after you place one, or when you click one outside drawing mode.
 *
 * It gives keyboard focus back once you have picked or typed a name, and lets key presses through
 * to the chart's shortcuts (which already ignore typing in a text box). Holding on to them left
 * Escape and the trade hotkeys dead until you clicked elsewhere, and that click drew another line.
 */
export function LevelLabelBar({ kind, label, onPick, onClose }: LevelLabelBarProps) {
  const [custom, setCustom] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const button = (text: string, active: boolean, onClick: () => void, testId: string) => (
    <button
      type="button"
      data-testid={testId}
      onClick={(e) => { e.stopPropagation(); e.currentTarget.blur(); onClick(); }}
      style={{
        background: active ? '#ff9800' : 'rgba(255,255,255,0.08)',
        color: active ? '#000' : '#e0e0e0',
        border: '1px solid rgba(255,152,0,0.6)',
        borderRadius: 4,
        padding: '2px 8px',
        fontSize: 11,
        fontWeight: 700,
        cursor: 'pointer',
      }}
    >
      {text}
    </button>
  );

  return (
    <div
      data-testid="level-label-bar"
      onClick={(e) => e.stopPropagation()}
      style={{
        background: 'rgba(20,20,20,0.92)', border: '1px solid rgba(255,152,0,0.6)',
        borderRadius: 6, padding: '4px 6px', pointerEvents: 'auto',
        display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center',
      }}
    >
      <span style={{ fontSize: 11, color: '#bbb', marginRight: 2 }}>{kind === 'rays' ? 'Level:' : 'Box:'}</span>
      {LEVEL_LABELS.map((l) => button(l, label === l, () => onPick(l), `level-label-${l}`))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const text = custom.trim();
          if (text) onPick(text);
          setCustom('');
          inputRef.current?.blur();
        }}
        style={{ display: 'flex' }}
      >
        <input
          ref={inputRef}
          data-testid="level-label-custom"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="Other"
          maxLength={20}
          style={{ width: 64, fontSize: 11, padding: '2px 4px', background: '#111', color: '#eee', border: '1px solid #444', borderRadius: 4 }}
        />
      </form>
      {label !== undefined && button('No name', false, () => onPick(undefined), 'level-label-clear')}
      {button('✕', false, onClose, 'level-label-close')}
    </div>
  );
}
