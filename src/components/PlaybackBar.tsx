import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Play, Pause, SkipForward, SkipBack, RotateCcw, ListFilter, ArrowRight } from 'lucide-react';
import { usePlaybackStore, isoToMs } from '../store/usePlaybackStore';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { formatDate } from '../lib/dateFormat';
import { SESSION_TAPE_START_ET, getTzForTicker, getTzLabel, getUtcTimeFromEt, stepTradingDay } from '../lib/timezones';

interface PlaybackBarProps {
  totalRealized: number;
  totalUnrealized: number;
  isDbLoaded: boolean;
  sessionTicker: string;
  onResetToOpen: () => void;
  minStepMinutes: number;
  isTapeOpen?: boolean;
  onToggleTape?: () => void;
  onNextSymbol?: () => void;
  nextSymbol?: string;
  /** The replayed date, and a way to move to another trading day. */
  selectedDate?: string;
  onChangeDate?: (date: string) => void;
}

/** Built once: `Number#toLocaleString(undefined, opts)` constructs a NumberFormat per call. */
const PNL_FORMAT = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Width of an "HH:MM" label (9px JetBrains Mono) and the smallest gap between two of them, in px. */
const LABEL_PX = 27;
const LABEL_GAP_PX = 4;

/**
 * The slider marks whose time label has room on a track `width` px wide. The start, 09:30 and the
 * end come first; the rest fill in where they do not touch. Unmeasured (0) shows all of them.
 */
export function labelsThatFit(marks: readonly { timeMs: number; percent: number; isMajor: boolean }[], width: number): Set<number> {
  if (width <= 0) return new Set(marks.map((m) => m.timeMs));
  const shown: { timeMs: number; left: number }[] = [];
  for (const mark of [...marks.filter((m) => m.isMajor), ...marks.filter((m) => !m.isMajor)]) {
    const x = (mark.percent / 100) * width;
    const left = mark.percent === 0 ? 0 : mark.percent === 100 ? width - LABEL_PX : x - LABEL_PX / 2;
    if (mark.isMajor || shown.every((s) => Math.abs(s.left - left) >= LABEL_PX + LABEL_GAP_PX)) shown.push({ timeMs: mark.timeMs, left });
  }
  return new Set(shown.map((s) => s.timeMs));
}

export function PlaybackBar({
  totalRealized,
  totalUnrealized,
  isDbLoaded,
  sessionTicker,
  onResetToOpen,
  minStepMinutes,
  isTapeOpen = false,
  onToggleTape,
  onNextSymbol,
  nextSymbol,
  selectedDate,
  onChangeDate,
}: PlaybackBarProps) {
  const currentTime = usePlaybackStore((state) => state.currentTime);
  const isPaused = usePlaybackStore((state) => state.isPaused);
  const playbackSpeed = usePlaybackStore((state) => state.playbackSpeed);
  const masterData = usePlaybackStore((state) => state.masterData);

  // Tick Replay Store State
  const isLoadingTicks = usePlaybackStore((state) => state.isLoadingTicks);
  const tickLoadErrors = usePlaybackStore((state) => state.tickLoadErrors);
  const bufferedTicks = usePlaybackStore((state) => state.bufferedTicks);
  const currentTickIndex = usePlaybackStore((state) => state.currentTickIndex);
  const totalTicks = usePlaybackStore((state) => state.totalTicks);

  const setPaused = usePlaybackStore((state) => state.setPaused);
  const setPlaybackSpeed = usePlaybackStore((state) => state.setPlaybackSpeed);
  const stepForward = usePlaybackStore((state) => state.stepForward);
  const stepBackward = usePlaybackStore((state) => state.stepBackward);
  const stepMinutes = usePlaybackStore((state) => state.stepMinutes);
  const setStepMinutes = usePlaybackStore((state) => state.setStepMinutes);
  const seekTickIndex = usePlaybackStore((state) => state.seekTickIndex);
  const seekTickTime = usePlaybackStore((state) => state.seekTickTime);

  // Persisted session bounds across seeks (REV-SCRUB-01 / PROBE 6)
  const sessionBoundsRef = useRef<{
    sessionKey: string;
    min: number | null;
    max: number | null;
  }>({ sessionKey: '', min: null, max: null });

  const { minTime, maxTime } = useMemo(() => {
    const tz = getTzForTicker(sessionTicker);
    const dataTime = bufferedTicks[0]?.time ?? masterData[0]?.time ?? (currentTime !== null ? new Date(currentTime).toISOString() : '');
    const dateStr = dataTime 
      ? (dataTime.includes('T') ? formatDate(new Date(dataTime.replace(' ', 'T')), 'en-CA', { timeZone: tz }) : dataTime.split(' ')[0])
      : (currentTime !== null ? formatDate(currentTime, 'en-CA', { timeZone: tz }) : '');

    const getMsForTimeStr = (date: string, hhMm: string): number => {
      if (tz === 'America/New_York') {
        const utcStr = getUtcTimeFromEt(date, hhMm);
        return new Date(utcStr.replace(' ', 'T') + 'Z').getTime();
      } else {
        return new Date(`${date}T${hhMm}:00Z`).getTime();
      }
    };

    const isUsEquity = tz === 'America/New_York';
    const marketPreStartMs = (dateStr && isUsEquity) ? getMsForTimeStr(dateStr, SESSION_TAPE_START_ET) : null;
    const marketCloseMs = (dateStr && isUsEquity) ? getMsForTimeStr(dateStr, '16:00') : null;

    let min: number | null = null;
    let max: number | null = null;

    if (marketPreStartMs !== null) {
      min = marketPreStartMs;
    } else if (bufferedTicks.length > 0) {
      min = isoToMs(bufferedTicks[0].time);
    } else if (masterData.length > 0) {
      min = isoToMs(masterData[0].time);
    }

    // An entry time before 08:30 moves the start back. The first tick does not: the tape leads with
    // the last tick before its start, which for a quiet stock can be hours earlier.
    if (currentTime !== null) {
      if (min !== null) min = Math.min(min, currentTime);
      else min = currentTime;
    }

    if (marketCloseMs !== null) {
      max = marketCloseMs;
    } else if (bufferedTicks.length > 0) {
      max = isoToMs(bufferedTicks[bufferedTicks.length - 1].time);
    } else if (masterData.length > 0) {
      max = isoToMs(masterData[masterData.length - 1].time);
    }

    // Only allow max to exceed market close if currentTime is explicitly past market close
    if (currentTime !== null && max !== null && currentTime > max) {
      max = currentTime;
    }

    const currentSessionKey = `${sessionTicker}_${dateStr}`;

    if (!dataTime && currentTime === null) {
      sessionBoundsRef.current = { sessionKey: '', min: null, max: null };
    } else if (currentSessionKey !== sessionBoundsRef.current.sessionKey) {
      sessionBoundsRef.current = {
        sessionKey: currentSessionKey,
        min: min !== null ? Math.floor(min / 1000) * 1000 : null,
        max: max !== null ? Math.floor(max / 1000) * 1000 : null,
      };
    } else {
      if (min !== null) {
        if (sessionBoundsRef.current.min !== null) {
          min = Math.min(min, sessionBoundsRef.current.min);
        }
        sessionBoundsRef.current.min = Math.floor(min / 1000) * 1000;
      }
      if (max !== null) {
        if (sessionBoundsRef.current.max !== null) {
          if (marketCloseMs !== null) {
            max = currentTime !== null && currentTime > marketCloseMs ? currentTime : marketCloseMs;
          } else {
            max = Math.max(max, sessionBoundsRef.current.max);
          }
        }
        sessionBoundsRef.current.max = Math.floor(max / 1000) * 1000;
      }
    }

    if (min !== null && max !== null) {
      min = Math.floor(min / 1000) * 1000;
      max = Math.floor(max / 1000) * 1000;
      if (min >= max) {
        max = min + 60000;
      }
    }

    return { minTime: min, maxTime: max };
  }, [bufferedTicks, masterData, currentTime, sessionTicker]);

  const [jumpTimeText, setJumpTimeText] = useState('');
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPercent, setHoverPercent] = useState<number>(0);
  const [isHovering, setIsHovering] = useState<boolean>(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const timelineMarks = useMemo(() => {
    if (minTime === null || maxTime === null || minTime >= maxTime) return [];
    const durationMs = maxTime - minTime;

    let intervalMs = 3600000;
    if (durationMs <= 5 * 60 * 1000) {
      intervalMs = 60 * 1000;
    } else if (durationMs <= 15 * 60 * 1000) {
      intervalMs = 2 * 60 * 1000;
    } else if (durationMs <= 30 * 60 * 1000) {
      intervalMs = 5 * 60 * 1000;
    } else if (durationMs <= 60 * 60 * 1000) {
      intervalMs = 10 * 60 * 1000;
    } else if (durationMs <= 2 * 3600 * 1000) {
      intervalMs = 15 * 60 * 1000;
    } else if (durationMs <= 5 * 3600 * 1000) {
      intervalMs = 30 * 60 * 1000;
    } else if (durationMs <= 12 * 3600 * 1000) {
      intervalMs = 60 * 60 * 1000;
    } else if (durationMs <= 24 * 3600 * 1000) {
      intervalMs = 2 * 3600 * 1000;
    } else {
      intervalMs = 4 * 3600 * 1000;
    }

    const tz = getTzForTicker(sessionTicker);
    const dateStr = formatDate(minTime, 'en-CA', { timeZone: tz });

    const getMsForTimeStr = (hhMm: string): number => {
      if (tz === 'America/New_York') {
        const utcStr = getUtcTimeFromEt(dateStr, hhMm);
        return new Date(utcStr.replace(' ', 'T') + 'Z').getTime();
      } else {
        return new Date(`${dateStr}T${hhMm}:00Z`).getTime();
      }
    };

    const formatMark = (ms: number) => {
      return formatDate(ms, 'en-US', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    };

    const isUsEquity = tz === 'America/New_York';
    const t930 = isUsEquity ? getMsForTimeStr('09:30') : -1;

    // Build raw candidates
    const rawTimes = new Set<number>();
    rawTimes.add(minTime);
    rawTimes.add(maxTime);

    if (t930 >= minTime && t930 <= maxTime) {
      rawTimes.add(t930);
    }

    // Intermediate regular marks
    const firstIntervalTime = Math.ceil(minTime / intervalMs) * intervalMs;
    for (let t = firstIntervalTime; t < maxTime; t += intervalMs) {
      if (t > minTime) {
        rawTimes.add(t);
      }
    }

    const sortedTimes = Array.from(rawTimes).sort((a, b) => a - b);
    const essentialTimes = new Set<number>([minTime, maxTime]);
    if (t930 >= minTime && t930 <= maxTime) essentialTimes.add(t930);

    const marks: Array<{
      timeMs: number;
      percent: number;
      label: string;
      isMajor: boolean;
      isKeyMilestone?: boolean;
      isStaggered?: boolean;
      color?: string;
    }> = [];

    for (let i = 0; i < sortedTimes.length; i++) {
      const t = sortedTimes[i];
      const pct = ((t - minTime) / durationMs) * 100;
      const isEssential = essentialTimes.has(t);

      // Non-essential intermediate marks skip if too close to edges or previous mark
      if (!isEssential) {
        if (pct < 5 || pct > 95) continue;
        const prev = marks[marks.length - 1];
        if (prev && (pct - prev.percent) < 4) continue;
      }

      const prev = marks[marks.length - 1];
      // Stagger if very close (< 4.5% distance) to previous mark so labels don't collide
      const isStaggered = Boolean(prev && (pct - prev.percent) < 4.5 && !prev.isStaggered);

      const is930 = t === t930;

      marks.push({
        timeMs: t,
        percent: pct,
        label: formatMark(t),
        isMajor: isEssential,
        isKeyMilestone: is930,
        isStaggered,
        color: is930 ? '#26a69a' : undefined,
      });
    }

    return marks;
  }, [minTime, maxTime, sessionTicker]);

  // The track's real width decides which time labels fit. Zero until it is measured.
  // Held in state because the track is not on the page until the session has loaded.
  const [trackWidth, setTrackWidth] = useState(0);
  const [trackEl, setTrackEl] = useState<HTMLDivElement | null>(null);
  const attachTrack = useCallback((el: HTMLDivElement | null) => { trackRef.current = el; setTrackEl(el); }, []);
  useEffect(() => {
    if (!trackEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setTrackWidth(trackEl.clientWidth));
    observer.observe(trackEl);
    return () => observer.disconnect();
  }, [trackEl]);
  const visibleLabels = useMemo(() => labelsThatFit(timelineMarks, trackWidth), [timelineMarks, trackWidth]);

  const handleTrackMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!trackRef.current || minTime === null || maxTime === null || minTime >= maxTime) return;
    const rect = trackRef.current.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const ratio = rect.width > 0 ? offsetX / rect.width : 0;
    const pct = ratio * 100;
    const time = minTime + ratio * (maxTime - minTime);
    setHoverPercent(pct);
    setHoverTime(Math.floor(time / 1000) * 1000);
  };

  const sliderValue = (minTime !== null && maxTime !== null && currentTime !== null)
    ? Math.max(minTime, Math.min(currentTime, maxTime))
    : (minTime ?? 0);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = parseInt(e.target.value, 10);
    const val = Math.floor(rawVal / 1000) * 1000;
    seekTickTime(val);
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = jumpTimeText.trim();
    if (!trimmed) return;
    const parts = trimmed.split(':');
    if (parts.length >= 2) {
      const hh = parts[0].padStart(2, '0');
      const mm = parts[1].padStart(2, '0');
      const ss = parts[2] ? parts[2].padStart(2, '0') : '00';
      const baseMs = currentTime || minTime || Date.now();
      const tz = getTzForTicker(sessionTicker);
      const dateStr = formatDate(baseMs, 'en-CA', { timeZone: tz });
      const targetUtcStr = getUtcTimeFromEt(dateStr, `${hh}:${mm}`);
      let targetMs = new Date(targetUtcStr.replace(' ', 'T') + 'Z').getTime();
      targetMs += parseInt(ss, 10) * 1000;
      if (!isNaN(targetMs)) {
        seekTickTime(targetMs);
        setJumpTimeText('');
      }
    }
  };

  const formatTimeOnly = (ms: number | null) => {
    if (!ms) return '--:--:--';
    const tz = getTzForTicker(sessionTicker);
    return formatDate(ms, 'en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  };

  const formatDisplayTime = (ms: number | null) => {
    if (!ms) return '--:--:--';
    const tz = getTzForTicker(sessionTicker);
    const label = getTzLabel(tz);

    const date = new Date(ms);
    const timeStr = formatDate(date, 'en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const msDigits = String(date.getMilliseconds()).padStart(3, '0');
    return `${timeStr}.${msDigits} ${label}`;
  };

  const togglePlay = () => {
    if (isPaused && minTime !== null && maxTime !== null && currentTime !== null && currentTime >= maxTime) {
      seekTickTime(minTime);
      setPaused(false);
    } else if (isPaused && currentTickIndex >= totalTicks - 1 && totalTicks > 0) {
      seekTickIndex(0);
      setPaused(false);
    } else {
      setPaused(!isPaused);
    }
  };

  const currentDateStr = useMemo(() => {
    if (!currentTime) return '';
    const tz = getTzForTicker(sessionTicker);
    return formatDate(currentTime, 'en-CA', { timeZone: tz });
  }, [currentTime, sessionTicker]);

  // Memoised: this scanned all ~5000 bars on every playback frame.
  // Bar times are UTC, so a US stock's day is compared as a span of time: the bars of the evening
  // before (19:00-20:00 ET is already the next UTC date) are not this day's data.
  const hasBarsForCurrentDate = useMemo(() => {
    if (!currentDateStr) return false;
    if (getTzForTicker(sessionTicker) !== 'America/New_York') return masterData.some((b) => b.time.startsWith(currentDateStr));
    const start = isoToMs(getUtcTimeFromEt(currentDateStr, '00:00'));
    return masterData.some((b) => { const ms = isoToMs(b.time); return ms >= start && ms < start + 86_400_000; });
  }, [masterData, currentDateStr, sessionTicker]);
  const canPlay = bufferedTicks.length > 0 || hasBarsForCurrentDate;

  return (
    <div 
      className="playback-bar" 
      data-ticks-loading={isLoadingTicks ? "true" : "false"}
      data-total-ticks={totalTicks}
      style={{ paddingLeft: '16px', display: 'flex', alignItems: 'center', columnGap: '10px' }}
    >
      
      {/* PnL metrics */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: '10px', 
        fontSize: '0.75rem', fontWeight: 700, fontFamily: 'JetBrains Mono, monospace',
        marginRight: '12px', paddingRight: '12px', borderRight: '1px solid rgba(255,255,255,0.1)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span style={{ color: 'var(--text-secondary)' }}>R:</span>
          <span style={{ color: totalRealized >= 0 ? '#26a69a' : '#ef5350' }}>
            {totalRealized >= 0 ? '+' : ''}{PNL_FORMAT.format(totalRealized)}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span style={{ color: 'var(--text-secondary)' }}>U:</span>
          <span style={{ color: totalUnrealized >= 0 ? '#26a69a' : '#ef5350' }}>
            {totalUnrealized >= 0 ? '+' : ''}{PNL_FORMAT.format(totalUnrealized)}
          </span>
        </div>
      </div>

      {/* Current Replay Time Display */}
      <div className="time-display" style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', minWidth: '125px' }}>
        {formatDisplayTime(currentTime)}
      </div>

      {/* Shown when nothing is loaded, or when the chosen day has no data of its own (a day that has
          not happened yet still loads the bars before it, so the charts alone do not say so). */}
      {((bufferedTicks.length === 0 && masterData.length === 0) || (!canPlay && !isLoadingTicks)) && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: '11px',
          padding: '2px 8px',
          backgroundColor: 'rgba(239, 83, 80, 0.15)',
          color: '#ef5350',
          borderRadius: '4px',
          border: '1px solid rgba(239, 83, 80, 0.3)',
          whiteSpace: 'nowrap'
        }}>
          Market Closed / No Data
        </div>
      )}

      {/* Tick tape failed to load (timeout / backend error): say so instead of silently
          replaying the symbol from synthesized 1-minute bar prices. */}
      {tickLoadErrors.length > 0 && !isLoadingTicks && (
        <div
          data-testid="tick-load-error"
          title="The tick tape for these symbols failed to load. They replay from 1-minute bars until the session is re-initialized."
          style={{
            display: 'flex',
            alignItems: 'center',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '11px',
            padding: '2px 8px',
            backgroundColor: 'rgba(255, 167, 38, 0.15)',
            color: '#ffa726',
            borderRadius: '4px',
            border: '1px solid rgba(255, 167, 38, 0.3)',
            whiteSpace: 'nowrap'
          }}
        >
          Ticks failed: {tickLoadErrors.join(', ')}
        </div>
      )}

      {/* Playback Transport Controls */}
      <div className="playback-controls" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <button 
          className="btn-icon" 
          onClick={stepBackward} 
          data-testid="step-backward-btn"
          title={stepMinutes === 0 ? "Step 1 Tick Backward" : `Step ${stepMinutes}m Backward`}
          aria-label={stepMinutes === 0 ? "Step 1 Tick Backward" : `Step ${stepMinutes}m Backward`}
        >
          <SkipBack size={18} />
        </button>
        <button 
          className="btn-primary" 
          onClick={togglePlay} 
          disabled={!canPlay || isLoadingTicks}
          title={!canPlay ? "Market Closed: No data recorded for this date" : undefined}
          style={{ padding: '4px 12px', fontSize: '11px', fontWeight: 700 }}
        >
          {isLoadingTicks ? 'LOADING...' : (!isPaused ? <Pause size={16} /> : <Play size={16} />)}
          {isLoadingTicks ? '' : (!isPaused ? 'PAUSE' : 'PLAY')}
        </button>
        <button 
          className="btn-icon" 
          onClick={stepForward} 
          data-testid="step-forward-btn"
          title={stepMinutes === 0 ? "Step 1 Tick Forward" : `Step ${stepMinutes}m Forward`}
          aria-label={stepMinutes === 0 ? "Step 1 Tick Forward" : `Step ${stepMinutes}m Forward`}
        >
          <SkipForward size={18} />
        </button>
        <button className="btn-icon" onClick={onResetToOpen} title="Reset to Start"><RotateCcw size={18} /></button>

        {/* Step Size Selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '4px' }}>
          <span style={{ fontSize: '10px', color: 'var(--text-secondary)', fontWeight: 600 }}>STEP</span>
          <select 
            data-testid="playback-step-select"
            aria-label="Playback step size"
            value={stepMinutes} 
            onChange={(e) => setStepMinutes(parseFloat(e.target.value))}
            style={{
              width: 'auto',
              padding: '2px 4px',
              fontSize: '11px',
              fontFamily: 'JetBrains Mono, monospace',
              background: 'rgba(0,0,0,0.2)',
              border: '1px solid #2a2e39',
              borderRadius: '3px',
              color: '#d1d4dc',
              cursor: 'pointer'
            }}
          >
            <option value={1}>1m</option>
            <option value={2}>2m</option>
            <option value={3}>3m</option>
            <option value={5}>5m</option>
            <option value={10}>10m</option>
            <option value={15}>15m</option>
            <option value={30}>30m</option>
            <option value={0}>1 tick</option>
          </select>
        </div>

        {/* Previous / next trading day */}
        {onChangeDate && selectedDate && (
          <DayButtons selectedDate={selectedDate} onChangeDate={onChangeDate} />
        )}

        {/* Next Symbol Button */}
        {onNextSymbol && (
          <button
            className="btn-icon"
            onClick={onNextSymbol}
            data-testid="next-symbol-btn"
            title={nextSymbol ? `Next Symbol: ${nextSymbol} (Space)` : "Next Symbol (Space)"}
            aria-label={nextSymbol ? `Next Symbol: ${nextSymbol}` : "Next Symbol"}
            style={{
              padding: '4px 8px',
              backgroundColor: 'rgba(255, 255, 255, 0.05)',
              color: '#d1d4dc',
              border: '1px solid #2a2e39',
              borderRadius: '4px',
              fontSize: '11px',
              fontFamily: 'JetBrains Mono, monospace',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              marginLeft: '4px',
              userSelect: 'none',
              flexShrink: 0,
            }}
          >
            <ArrowRight size={14} />
            <span>NEXT SYMBOL</span>
          </button>
        )}
      </div>

      {/* Slider and speed controls stay together: when the window is too narrow for one row, this
          group moves to a second row as a whole (see .playback-bar) instead of overlapping. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 0', minWidth: 'min-content' }}>
      {/* Time-based scrubber slider */}
      {canPlay && minTime !== null && maxTime !== null && (
        <div 
          className="playback-seek-container"
          style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: '10px', 
            flex: 1, 
            minWidth: 'min-content'
          }}
        >
          {/* Main Scrubber Track Wrapper with Markers & Hover Tooltip */}
          <div
            ref={attachTrack}
            className="playback-scrubber-wrapper"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              flex: 1,
              position: 'relative',
              minWidth: '320px', // below this 08:30 and 09:30 run into each other
              padding: '2px 0',
            }}
            onMouseEnter={() => setIsHovering(true)}
            onMouseLeave={() => setIsHovering(false)}
            onMouseMove={handleTrackMouseMove}
          >
            {/* Hover timestamp tooltip & guide line */}
            {isHovering && hoverTime !== null && (
              <>
                <div
                  data-testid="playback-hover-timestamp"
                  style={{
                    position: 'absolute',
                    bottom: 'calc(100% + 4px)',
                    left: `${hoverPercent}%`,
                    transform: 'translateX(-50%)',
                    backgroundColor: '#1e222d',
                    color: '#2962ff',
                    border: '1px solid #2962ff',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                    borderRadius: '3px',
                    padding: '1px 5px',
                    fontSize: '10px',
                    fontFamily: 'JetBrains Mono, monospace',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                    zIndex: 100,
                  }}
                >
                  {formatTimeOnly(hoverTime)}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: '12px',
                    left: `${hoverPercent}%`,
                    width: '1px',
                    backgroundColor: 'rgba(41, 98, 255, 0.4)',
                    pointerEvents: 'none',
                    zIndex: 5,
                  }}
                />
              </>
            )}

            <input
              type="range"
              list="playback-time-markers"
              data-testid="playback-time-slider"
              aria-label="Time-based playback slider"
              min={minTime}
              max={maxTime}
              step={1000}
              value={sliderValue}
              onChange={handleSliderChange}
              title={`Replay Time: ${formatTimeOnly(sliderValue)} (${currentTickIndex >= 0 ? currentTickIndex + 1 : 0}/${totalTicks} ticks)`}
              style={{
                width: '100%',
                accentColor: '#2962ff',
                cursor: 'pointer',
                margin: 0,
                height: '14px',
              }}
            />

            {/* Datalist for browser native ticks */}
            <datalist id="playback-time-markers">
              {timelineMarks.map((m) => (
                <option key={m.timeMs} value={m.timeMs} label={m.label} />
              ))}
            </datalist>

            {/* Visual timestamp marks along the seek track */}
            <div
              data-testid="playback-timeline-marks"
              style={{
                position: 'relative',
                width: '100%',
                height: '15px',
                marginTop: '1px',
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            >
              {timelineMarks.map((mark, idx) => (
                <div
                  key={mark.timeMs}
                  data-testid={`timeline-mark-${idx}`}
                  style={{
                    position: 'absolute',
                    left: `${mark.percent}%`,
                    top: mark.isStaggered && trackWidth === 0 ? '5px' : '0px',
                    transform: mark.percent === 0 ? 'none' : mark.percent === 100 ? 'translateX(-100%)' : 'translateX(-50%)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: mark.percent === 0 ? 'flex-start' : mark.percent === 100 ? 'flex-end' : 'center',
                    fontSize: '9px',
                    fontFamily: 'JetBrains Mono, monospace',
                    fontWeight: mark.isKeyMilestone ? 700 : 400,
                    color: mark.color || '#787b86',
                    lineHeight: 1,
                  }}
                >
                  <span
                    style={{
                      width: mark.isKeyMilestone ? '2px' : '1px',
                      height: mark.isStaggered && trackWidth === 0 ? '5px' : '3px',
                      backgroundColor: mark.color || (mark.isMajor ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.2)'),
                      marginBottom: '1px',
                    }}
                  />
                  {visibleLabels.has(mark.timeMs) && <span data-testid="timeline-label">{mark.label}</span>}
                </div>
              ))}
            </div>
          </div>

          {/* Time display, Jump form & tick counter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <span 
              data-testid="playback-time-label"
              title={`Current: ${formatTimeOnly(sliderValue)} | End: ${formatTimeOnly(maxTime)}`}
              style={{ fontSize: '11px', color: '#787b86', fontFamily: 'JetBrains Mono, monospace', whiteSpace: 'nowrap' }}
            >
              {formatTimeOnly(sliderValue)} / {formatTimeOnly(maxTime)}
            </span>
            <form 
              onSubmit={handleJumpSubmit}
              style={{ display: 'flex', alignItems: 'center' }}
            >
              <input
                type="text"
                data-testid="time-jump-input"
                aria-label="Jump to time HH:MM:SS"
                placeholder="HH:MM:SS"
                value={jumpTimeText}
                onChange={(e) => setJumpTimeText(e.target.value)}
                style={{
                  width: '64px',
                  height: '20px',
                  padding: '2px 4px',
                  fontSize: '10px',
                  fontFamily: 'JetBrains Mono, monospace',
                  backgroundColor: 'rgba(0, 0, 0, 0.3)',
                  border: '1px solid #2a2e39',
                  borderRadius: '3px',
                  color: '#d1d4dc',
                  textAlign: 'center',
                }}
                title="Jump to specific time (e.g. 09:30:00 or 10:15)"
              />
            </form>
            {/* Subtle tick counter display */}
            <span 
              data-testid="tick-counter" 
              title="Current tick / total buffered ticks"
              style={{ fontSize: '9px', color: '#555865', fontFamily: 'JetBrains Mono, monospace', whiteSpace: 'nowrap' }}
            >
              {currentTickIndex >= 0 ? currentTickIndex + 1 : 0}/{totalTicks}
            </span>
          </div>
        </div>
      )}

      {/* Speed Multiplier */}
      <div style={{display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto', flexShrink: 0}}>
        <span style={{fontSize: '0.75rem', color: 'var(--text-secondary)'}}>SPEED</span>
        <select 
          data-testid="playback-speed-select"
          aria-label="Playback speed"
          value={playbackSpeed} 
          onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))} 
          style={{width: 'auto', padding: '2px 6px', fontSize: '11px', background: 'rgba(0,0,0,0.2)', border: '1px solid #2a2e39', borderRadius: '3px', color: '#d1d4dc', cursor: 'pointer'}}
        >
          <option value={0.5}>0.5x</option>
          <option value={1}>1.0x</option>
          <option value={2}>2.0x</option>
          <option value={5}>5.0x</option>
          <option value={10}>10.0x</option>
          <option value={25}>25.0x</option>
          <option value={50}>50.0x</option>
          <option value={100}>100.0x</option>
        </select>

        <PauseAtLevelsToggle />

        {/* Time & Sales Toggle Button */}
        {onToggleTape && (
          <button
            onClick={onToggleTape}
            className={`btn-icon ${isTapeOpen ? 'active' : ''}`}
            style={{
              padding: '4px 8px',
              backgroundColor: isTapeOpen ? '#2962ff' : 'rgba(0,0,0,0.2)',
              color: isTapeOpen ? '#ffffff' : '#787b86',
              border: '1px solid #2a2e39',
              borderRadius: '4px',
              fontSize: '11px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              cursor: 'pointer',
            }}
            title="Toggle Time & Sales Order Flow Tape"
          >
            <ListFilter size={14} />
            <span>TAPE</span>
          </button>
        )}
      </div>
      </div>
    </div>
  );
}

/** On/off for pausing the replay when a candle closes past one of your levels. */
function PauseAtLevelsToggle() {
  const on = useWorkspaceStore((s) => s.pauseAtLevels);
  const setOn = useWorkspaceStore((s) => s.setPauseAtLevels);
  return (
    <button
      type="button"
      data-testid="pause-at-levels-toggle"
      aria-pressed={on}
      onClick={() => setOn(!on)}
      title="Pause when a candle closes past one of your levels"
      style={{
        padding: '4px 8px',
        backgroundColor: on ? '#ff9800' : 'rgba(0,0,0,0.2)',
        color: on ? '#000000' : '#787b86',
        border: '1px solid #2a2e39',
        borderRadius: '4px',
        fontSize: '11px',
        fontWeight: 700,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      PAUSE AT LEVELS
    </button>
  );
}

/** Move to the previous or next NYSE trading day (weekends and market holidays are skipped). */
function DayButtons({ selectedDate, onChangeDate }: { selectedDate: string; onChangeDate: (date: string) => void }) {
  const prev = stepTradingDay(selectedDate, -1);
  const next = stepTradingDay(selectedDate, 1);
  const style: React.CSSProperties = {
    padding: '4px 8px',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    color: '#d1d4dc',
    border: '1px solid #2a2e39',
    borderRadius: '4px',
    fontSize: '11px',
    fontFamily: 'JetBrains Mono, monospace',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '4px' }}>
      <button type="button" data-testid="prev-day-btn" onClick={() => onChangeDate(prev)} title={`Previous trading day: ${prev}`} aria-label={`Previous trading day ${prev}`} style={style}>
        ◀ DAY
      </button>
      <span data-testid="replay-date" style={{ fontSize: '11px', color: 'var(--text-secondary)', fontFamily: 'JetBrains Mono, monospace', whiteSpace: 'nowrap' }}>{selectedDate}</span>
      <button type="button" data-testid="next-day-btn" onClick={() => onChangeDate(next)} title={`Next trading day: ${next}`} aria-label={`Next trading day ${next}`} style={style}>
        DAY ▶
      </button>
    </div>
  );
}
