import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Play, Pause, SkipForward, SkipBack, RotateCcw, ListFilter, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { usePlaybackStore, isoToMs } from '../store/usePlaybackStore';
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

/**
 * "09:35", "9:35:20", "0935" or "93520" as [HH, MM, SS], or null when it is not a time of day.
 * Without colons too, because a tablet's number keys may not have one.
 */
export function parseClock(text: string): [string, string, string] | null {
  const t = text.trim();
  const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(t) ?? /^(\d{1,2})(\d{2})(\d{2})$/.exec(t) ?? /^(\d{1,2})(\d{2})$/.exec(t);
  if (!m) return null;
  const [hh, mm, ss] = [m[1], m[2], m[3] ?? '00'].map((n) => n.padStart(2, '0'));
  return Number(hh) < 24 && Number(mm) < 60 && Number(ss) < 60 ? [hh, mm, ss] : null;
}

function formatClock(ms: number | null, ticker: string): string {
  if (!ms) return '--:--:--';
  return formatDate(ms, 'en-US', {
    timeZone: getTzForTicker(ticker),
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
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
  // Whole replay seconds. The playhead moves on every frame, but nothing here shows less than a
  // second, so the bar renders when the second changes. The clock's milliseconds and the tick
  // counter subscribe on their own (ReplayClock, TickCounter).
  const currentTime = usePlaybackStore((state) => (state.currentTime === null ? null : Math.floor(state.currentTime / 1000) * 1000));
  const isPaused = usePlaybackStore((state) => state.isPaused);
  const playbackSpeed = usePlaybackStore((state) => state.playbackSpeed);
  const masterData = usePlaybackStore((state) => state.masterData);

  // Tick Replay Store State
  const isLoadingTicks = usePlaybackStore((state) => state.isLoadingTicks);
  const tickLoadErrors = usePlaybackStore((state) => state.tickLoadErrors);
  const bufferedTicks = usePlaybackStore((state) => state.bufferedTicks);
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

  /** Move the replay to a time typed into the clock, on the day and in the time zone it shows. */
  const handleJump = (text: string): boolean => {
    const clock = parseClock(text);
    if (!clock) return false;
    const tz = getTzForTicker(sessionTicker);
    const dateStr = formatDate(currentTime || minTime || Date.now(), 'en-CA', { timeZone: tz });
    const [hh, mm, ss] = clock;
    const minuteMs = tz === 'America/New_York' ? isoToMs(getUtcTimeFromEt(dateStr, `${hh}:${mm}`)) : isoToMs(`${dateStr} ${hh}:${mm}:00`);
    seekTickTime(minuteMs + Number(ss) * 1000);
    return true;
  };

  const formatTimeOnly = (ms: number | null) => formatClock(ms, sessionTicker);

  const togglePlay = () => {
    const { currentTime: now, currentTickIndex } = usePlaybackStore.getState();
    if (isPaused && minTime !== null && maxTime !== null && now !== null && now >= maxTime) {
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

  const progress = minTime !== null && maxTime !== null ? ((sliderValue - minTime) / (maxTime - minTime)) * 100 : 0;
  const stepLabel = stepMinutes === 0 ? '1 Tick' : `${stepMinutes}m`;

  return (
    <div
      className="playback-bar"
      data-ticks-loading={isLoadingTicks ? "true" : "false"}
      data-total-ticks={totalTicks}
    >
      {/* Row 1: the timeline, across the whole bar */}
      <div className="playback-timeline-row">
        {canPlay && minTime !== null && maxTime !== null && (
          <div className="playback-seek-container" style={{ flex: 1 }}>
            <div
              ref={attachTrack}
              className="playback-scrubber-wrapper"
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              onMouseMove={handleTrackMouseMove}
            >
              {/* Hover timestamp tooltip & guide line */}
              {isHovering && hoverTime !== null && (
                <>
                  <div data-testid="playback-hover-timestamp" className="playback-hover-time" style={{ left: `${hoverPercent}%` }}>
                    {formatTimeOnly(hoverTime)}
                  </div>
                  <div className="playback-hover-line" style={{ left: `${hoverPercent}%` }} />
                </>
              )}

              <input
                type="range"
                list="playback-time-markers"
                data-testid="playback-time-slider"
                aria-label="Time-based playback slider"
                className="playback-slider"
                min={minTime}
                max={maxTime}
                step={1000}
                value={sliderValue}
                onChange={handleSliderChange}
                title={`Replay Time: ${formatTimeOnly(sliderValue)}`}
                style={{ '--progress': `${progress}%` } as React.CSSProperties}
              />

              {/* Datalist for browser native ticks */}
              <datalist id="playback-time-markers">
                {timelineMarks.map((m) => (
                  <option key={m.timeMs} value={m.timeMs} label={m.label} />
                ))}
              </datalist>

              {/* Visual timestamp marks along the seek track */}
              <div data-testid="playback-timeline-marks" className="playback-marks">
                {timelineMarks.map((mark, idx) => (
                  <div
                    key={mark.timeMs}
                    data-testid={`timeline-mark-${idx}`}
                    className={`playback-mark ${mark.isMajor ? 'is-major' : ''} ${mark.isKeyMilestone ? 'is-open' : ''}`}
                    style={{
                      left: `${mark.percent}%`,
                      top: mark.isStaggered && trackWidth === 0 ? '5px' : '0px',
                      transform: mark.percent === 0 ? 'none' : mark.percent === 100 ? 'translateX(-100%)' : 'translateX(-50%)',
                      alignItems: mark.percent === 0 ? 'flex-start' : mark.percent === 100 ? 'flex-end' : 'center',
                    }}
                  >
                    <span className="playback-mark-line" />
                    {visibleLabels.has(mark.timeMs) && <span data-testid="timeline-label">{mark.label}</span>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Shown when nothing is loaded, or when the chosen day has no data of its own (a day that has
            not happened yet still loads the bars before it, so the charts alone do not say so). */}
        {((bufferedTicks.length === 0 && masterData.length === 0) || (!canPlay && !isLoadingTicks)) && (
          <div className="playback-notice is-error">Market Closed / No Data</div>
        )}

        {/* Tick tape failed to load (timeout / backend error): say so instead of silently
            replaying the symbol from synthesized 1-minute bar prices. */}
        {tickLoadErrors.length > 0 && !isLoadingTicks && (
          <div
            data-testid="tick-load-error"
            className="playback-notice is-warning"
            title="The tick tape for these symbols failed to load. They replay from 1-minute bars until the session is re-initialized."
          >
            Ticks failed: {tickLoadErrors.join(', ')}
          </div>
        )}
      </div>

      {/* Row 2: when (left), transport (centre), account and tools (right). The side columns share the
          space left over equally, so nothing that changes width there can move the transport. */}
      <div className="playback-main-row">
        <div className="playback-group">
          <div className="playback-clock" data-testid="playback-time-label">
            <ReplayClock sessionTicker={sessionTicker} onJump={canPlay ? handleJump : undefined} />
            {maxTime !== null && <span className="playback-clock-end" title="End of the session">/ {formatTimeOnly(maxTime)}</span>}
          </div>
          {onChangeDate && selectedDate && (
            <DayButtons selectedDate={selectedDate} onChangeDate={onChangeDate} />
          )}
        </div>

        <div className="playback-controls">
          <button className="btn-icon" onClick={onResetToOpen} title="Reset to Start" aria-label="Reset to Start"><RotateCcw size={16} /></button>
          <button
            className="btn-icon"
            onClick={stepBackward}
            data-testid="step-backward-btn"
            title={`Step ${stepLabel} Backward`}
            aria-label={`Step ${stepLabel} Backward`}
          >
            <SkipBack size={18} />
          </button>
          <button
            className="btn-primary playback-play"
            onClick={togglePlay}
            disabled={!canPlay || isLoadingTicks}
            title={!canPlay ? "Market Closed: No data recorded for this date" : undefined}
          >
            {isLoadingTicks ? 'LOADING...' : (!isPaused ? <Pause size={16} /> : <Play size={16} />)}
            {isLoadingTicks ? '' : (!isPaused ? 'PAUSE' : 'PLAY')}
          </button>
          <button
            className="btn-icon"
            onClick={stepForward}
            data-testid="step-forward-btn"
            title={`Step ${stepLabel} Forward`}
            aria-label={`Step ${stepLabel} Forward`}
          >
            <SkipForward size={18} />
          </button>

          <div className="playback-field">
            <select
              data-testid="playback-step-select"
              aria-label="Playback step size"
              title="Step size"
              value={stepMinutes}
              onChange={(e) => setStepMinutes(parseFloat(e.target.value))}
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
          <div className="playback-field">
            <select
              data-testid="playback-speed-select"
              aria-label="Playback speed"
              title="Replay speed"
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))}
            >
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
              <option value={5}>5x</option>
              <option value={10}>10x</option>
              <option value={25}>25x</option>
              <option value={50}>50x</option>
              <option value={100}>100x</option>
            </select>
          </div>
        </div>

        <div className="playback-group is-right">
          <TickCounter />
          <div className="playback-pnl">
            <Pnl label="R:" title="Realized profit and loss" value={totalRealized} />
            <Pnl label="U:" title="Unrealized profit and loss" value={totalUnrealized} />
          </div>

          {onNextSymbol && (
            <button
              className="playback-btn"
              onClick={onNextSymbol}
              data-testid="next-symbol-btn"
              title={nextSymbol ? `Next Symbol: ${nextSymbol} (Space)` : "Next Symbol (Space)"}
              aria-label={nextSymbol ? `Next Symbol: ${nextSymbol}` : "Next Symbol"}
            >
              <span>NEXT<span className="playback-long-label"> SYMBOL</span></span>
              <ArrowRight size={14} />
            </button>
          )}

          {onToggleTape && (
            <button
              onClick={onToggleTape}
              className={`playback-btn ${isTapeOpen ? 'active' : ''}`}
              aria-pressed={isTapeOpen}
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

/**
 * The replay clock. Its milliseconds make it the only part of the bar that renders on every frame.
 * Press it to type another time: Enter, or leaving it, moves the replay there; Escape does not.
 */
function ReplayClock({ sessionTicker, onJump }: { sessionTicker: string; onJump?: (text: string) => boolean }) {
  const ms = usePlaybackStore((state) => state.currentTime);
  // The time shown when editing began, or null when it is not being edited.
  const [editing, setEditing] = useState<string | null>(null);
  if (!ms) return <span className="time-display">--:--:--</span>;
  const suffix = `.${String(new Date(ms).getMilliseconds()).padStart(3, '0')} ${getTzLabel(getTzForTicker(sessionTicker))}`;

  if (editing !== null && onJump) {
    return (
      <span className="time-display">
        <ClockInput initial={editing} onJump={onJump} onClose={() => setEditing(null)} />
        {/* Keeps its room, so nothing beside the clock moves. */}
        <span className="playback-clock-ms" style={{ visibility: 'hidden' }}>{suffix}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="time-display"
      data-testid="replay-clock"
      disabled={!onJump}
      onClick={() => setEditing(formatClock(ms, sessionTicker))}
      title="Press to change the time"
    >
      {formatClock(ms, sessionTicker)}
      <span className="playback-clock-ms">{suffix}</span>
    </button>
  );
}

function ClockInput({ initial, onJump, onClose }: { initial: string; onJump: (text: string) => boolean; onClose: () => void }) {
  const [text, setText] = useState(initial);
  const [isWrong, setIsWrong] = useState(false);
  const isDone = useRef(false); // closing takes the focus away, which must not count as leaving it
  const close = () => { isDone.current = true; onClose(); };
  // Unchanged text is not a jump: the replay may have played on since the clock was pressed.
  const submit = () => text.trim() === initial || onJump(text);
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (submit()) close(); else setIsWrong(true); }}
    >
      <input
        autoFocus
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="off"
        className={`playback-clock-input ${isWrong ? 'is-wrong' : ''}`}
        data-testid="time-jump-input"
        aria-label="Replay time"
        aria-invalid={isWrong}
        value={text}
        onChange={(e) => { setText(e.target.value); setIsWrong(false); }}
        onFocus={(e) => e.target.setSelectionRange(0, e.target.value.length)}
        onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
        onBlur={() => { if (!isDone.current) { submit(); close(); } }}
      />
    </form>
  );
}

function TickCounter() {
  const index = usePlaybackStore((state) => state.currentTickIndex);
  const total = usePlaybackStore((state) => state.totalTicks);
  return (
    <span data-testid="tick-counter" className="playback-tick-counter" title="Current tick / total buffered ticks">
      {index >= 0 ? index + 1 : 0}/{total}
    </span>
  );
}

function Pnl({ label, title, value }: { label: string; title: string; value: number }) {
  return (
    <span title={title}>
      <span className="playback-pnl-label">{label}</span>
      <span className={value >= 0 ? 'is-up' : 'is-down'}>{value >= 0 ? '+' : ''}{PNL_FORMAT.format(value)}</span>
    </span>
  );
}

/** Move to the previous or next NYSE trading day (weekends and market holidays are skipped). */
function DayButtons({ selectedDate, onChangeDate }: { selectedDate: string; onChangeDate: (date: string) => void }) {
  const prev = stepTradingDay(selectedDate, -1);
  const next = stepTradingDay(selectedDate, 1);
  return (
    <div className="playback-day">
      <button type="button" data-testid="prev-day-btn" onClick={() => onChangeDate(prev)} title={`Previous trading day: ${prev}`} aria-label={`Previous trading day ${prev}`}>
        <ChevronLeft size={16} />
      </button>
      <span data-testid="replay-date">{selectedDate}</span>
      <button type="button" data-testid="next-day-btn" onClick={() => onChangeDate(next)} title={`Next trading day: ${next}`} aria-label={`Next trading day ${next}`}>
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
