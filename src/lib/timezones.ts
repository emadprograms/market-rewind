const KNOWN_UTC_TICKERS = new Set([
  'BTC', 'ETH', 'SOL', 'ADA', 'XRP', 'DOT', 'DOGE', 'AVAX', 'LINK', 'LTC'
]);

export function getTzForTicker(ticker: string): string {
  if (!ticker) return 'UTC';
  
  const t = ticker.toUpperCase();
  
  if (
    t.includes('USD') || 
    t.includes('/') || 
    KNOWN_UTC_TICKERS.has(t) ||
    t.startsWith('^') || 
    t.startsWith('/') || 
    t.startsWith('=')
  ) {
    return 'UTC';
  }

  return 'America/New_York';
}

export function getTzLabel(tz: string): string {
  return tz === 'America/New_York' ? 'ET' : 'UTC';
}

const nyHourFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'
});
const etOffsetCache = new Map<string, number>();

/**
 * Hours to ADD to an ET wall-clock time on `dateStr` to get UTC (5 in EST, 4 in EDT), probed at
 * 14:00 UTC. Cached per date: building an Intl formatter per call made this one of the hottest
 * functions in a playback profile (the playback bar and every snapshot rebuild call it).
 */
export function getEtUtcOffsetHours(dateStr: string): number {
  let offset = etOffsetCache.get(dateStr);
  if (offset === undefined) {
    const nyHour = nyHourFormatter.format(new Date(`${dateStr}T14:00:00Z`));
    offset = 14 - parseInt(nyHour, 10);
    etOffsetCache.set(dateStr, offset);
  }
  return offset;
}

/**
 * Where a session's time slider begins (ET), and so where its ticks must begin too. Ticks used to
 * start at 09:10, the default entry time: earlier on the slider the ticket had no price and the
 * charts showed an estimated one.
 */
export const SESSION_TAPE_START_ET = '08:30';

export function getUtcTimeFromEt(dateStr: string, etTimeStr: string): string {
  const offsetHours = getEtUtcOffsetHours(dateStr);
  const [hh, mm] = etTimeStr.split(':');
  const localMs = new Date(`${dateStr}T${hh}:${mm}:00Z`).getTime();
  const targetUtcDate = new Date(localMs + (offsetHours * 3600000));
  return targetUtcDate.toISOString().replace('T', ' ').substring(0, 19);
}

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: 'numeric',
  hour12: false
});

let lastDay = -1;
let dayOffset = 0; // in minutes
let lastCloseDay = -1;
let lastCloseMinutes = 16 * 60;

/**
 * NYSE days that close at 13:00 ET instead of 16:00 (O6). From NYSE Group's published holiday and
 * early-closings calendars (2025-2027 and 2026-2028 releases), plus 2024. Extend each year.
 * The backend keeps the same list in tick_lake_reader.py (EARLY_CLOSE_DATES_ET).
 */
export const EARLY_CLOSE_DATES_ET: ReadonlySet<string> = new Set([
  '2024-07-03', '2024-11-29', '2024-12-24',
  '2025-07-03', '2025-11-28', '2025-12-24',
  '2026-11-27', '2026-12-24',
  '2027-11-26',
  '2028-07-03', '2028-11-24',
]);

/**
 * NYSE full-day holidays (market closed). 2026-2028 from NYSE Group's 2026-2028 holiday and
 * early-closings calendar; 2024-2025 from the earlier calendars. Extend each year.
 */
export const NYSE_HOLIDAYS_ET: ReadonlySet<string> = new Set([
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27', '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
  '2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25',
]);

/** True for a weekday that is not an NYSE holiday ("YYYY-MM-DD"). */
export function isNyseTradingDay(date: string): boolean {
  const d = new Date(`${date}T12:00:00Z`);
  if (isNaN(d.getTime())) return false;
  const day = d.getUTCDay();
  return day !== 0 && day !== 6 && !NYSE_HOLIDAYS_ET.has(date);
}

/** The NYSE trading day `step` days before (negative) or after (positive) `date`. */
export function stepTradingDay(date: string, step: 1 | -1): string {
  const d = new Date(`${date}T12:00:00Z`);
  if (isNaN(d.getTime())) return date;
  for (let i = 0; i < 14; i++) {
    d.setUTCDate(d.getUTCDate() + step);
    const next = d.toISOString().slice(0, 10);
    if (isNyseTradingDay(next)) return next;
  }
  return date;
}

/** Regular-hours close for an ET calendar date ("YYYY-MM-DD"), in minutes after ET midnight. */
export function rthCloseMinutesEt(etDate: string | null | undefined): number {
  return etDate && EARLY_CLOSE_DATES_ET.has(etDate) ? 13 * 60 : 16 * 60;
}

export function getSessionType(timestamp: number, ticker?: string): 'PRE' | 'RTH' | 'POST' | 'OTHER' {
  if (ticker) {
    const tz = getTzForTicker(ticker);
    if (tz === 'UTC') return 'RTH';
  }

  const date = new Date(timestamp * 1000);
  const day = Math.floor(timestamp / 86400);
  
  if (day !== lastDay) {
      // Recalculate offset for the day
      const nyStr = formatter.format(date); // "H:MM" or "HH:MM"
      const [h, m] = nyStr.split(':').map(Number);
      const utcHours = date.getUTCHours();
      const utcMinutes = date.getUTCMinutes();
      
      const nyTotal = h * 60 + m;
      const utcTotal = utcHours * 60 + utcMinutes;
      
      dayOffset = nyTotal - utcTotal;
      // Handle wrap around (day boundary)
      if (dayOffset > 720) dayOffset -= 1440;
      if (dayOffset < -720) dayOffset += 1440;
      
      lastDay = day;
  }
  
  const totalMinutesUTC = date.getUTCHours() * 60 + date.getUTCMinutes();
  let totalMinutes = totalMinutesUTC + dayOffset;
  if (totalMinutes < 0) totalMinutes += 1440;
  if (totalMinutes >= 1440) totalMinutes -= 1440;

  // Close for this instant's ET calendar day, for the early-close check. Cached per ET day: this
  // function is hot, and building a date string per call is not free.
  const etDayIndex = Math.floor((timestamp + dayOffset * 60) / 86400);
  if (etDayIndex !== lastCloseDay) {
    lastCloseDay = etDayIndex;
    lastCloseMinutes = rthCloseMinutesEt(new Date(etDayIndex * 86400000).toISOString().slice(0, 10));
  }
  const closeMinutes = lastCloseMinutes;

  if (totalMinutes >= 240 && totalMinutes < 570) return 'PRE';
  if (totalMinutes >= 570 && totalMinutes < closeMinutes) return 'RTH';
  if (totalMinutes >= closeMinutes && totalMinutes < 1200) return 'POST';
  return 'OTHER';
}

/**
 * Session label for a timestamp, in the vocabulary bars and ticks use ('REG' for regular hours).
 *
 * Use this whenever a session label has to be *produced* rather than read: synthesized ticks,
 * and data whose upstream label is unreliable (the data-harvester stamps every Capital.com tick
 * 'REG', 04:00-20:00 ET alike -- see .planning/debug/daily-1d-rth-session-leak.md). `isRthTick`
 * and `isRthBar` trust labels, so a fabricated 'REG' leaks pre/post-market data into RTH-only views.
 */
export function sessionLabelFor(timestampMs: number, ticker?: string): 'REG' | 'PRE' | 'POST' | 'OTHER' {
  const session = getSessionType(Math.floor(timestampMs / 1000), ticker);
  return session === 'RTH' ? 'REG' : session;
}

/**
 * Session label for a bar covering [startMs, startMs + spanMs), from the wall clock (O3).
 *
 * A bar inside one session gets that session's label. A bar that spans sessions (a 1H bar from
 * 09:00 ET holds 30 minutes of pre-market and 30 of regular hours) gets every session it covers,
 * in order, joined the way the backend writes composite labels ("PRE, REG"). Sessions change only
 * on whole minutes, so checking each minute's start is exact.
 */
export function sessionLabelForSpan(startMs: number, spanMs: number, ticker?: string): string {
  const labels: string[] = [];
  const step = 60_000;
  for (let t = startMs; t < startMs + spanMs; t += step) {
    const label = sessionLabelFor(t, ticker);
    if (label === 'OTHER') continue;
    if (labels[labels.length - 1] !== label && !labels.includes(label)) labels.push(label);
  }
  return labels.length > 0 ? labels.join(', ') : 'OTHER';
}

/**
 * Determines if a bar belongs to Regular Trading Hours (RTH).
 * Checks the session field first ('REG' or 'RTH'), then falls back to timestamp-based session calculation.
 */
export function isRthBar(bar: { time: string; session?: string }, ticker?: string, timeframe?: string): boolean {
  const normalizedTime = bar.time.includes('T') ? bar.time.replace('T', ' ') : bar.time;
  // The anchor-suffix shortcuts (midnight/noon/04:00/05:00 timestamps and
  // date-only strings identify already-aggregated daily bars) apply only when
  // no explicit intraday timeframe was supplied. A real 1-minute bar can share
  // the 12:00:00 UTC suffix (08:00 ET premarket) and must then be classified by
  // its session label / wall-clock time instead of being preserved as daily.
  const looksLikeAnchoredDailyBar =
    /^\d{4}-\d{2}-\d{2}$/.test(bar.time.trim()) ||
    normalizedTime.endsWith(' 00:00:00') ||
    normalizedTime.endsWith(' 12:00:00') ||
    normalizedTime.endsWith(' 04:00:00') ||
    normalizedTime.endsWith(' 05:00:00');
  const isDaily = timeframe === '1D' || (timeframe === undefined && looksLikeAnchoredDailyBar);

  if (isDaily) {
    if (bar.session) {
      const s = bar.session.toUpperCase();
      // If daily bar contains regular trading hours, preserve it
      if (s.includes('REG') || s.includes('RTH')) {
        return true;
      }
      // If daily bar is strictly outside regular trading hours (e.g. only PRE or only POST)
      if (s.includes('PRE') || s.includes('POST') || s.includes('ETH') || s === 'OTHER') {
        return false;
      }
    }
    // Daily bars without explicit session (or default daily aggregates) are preserved
    return true;
  }

  // Intraday bars: check session first
  if (bar.session) {
    const s = bar.session.toUpperCase();
    if (s.includes('PRE') || s.includes('POST') || s.includes('ETH') || s === 'OTHER') {
      return false;
    }
    if (s === 'REG' || s === 'RTH' || s.includes('REG')) {
      return true;
    }
  }

  const rawTime = bar.time.includes('T') ? bar.time : bar.time.replace(' ', 'T') + (bar.time.includes('Z') ? '' : 'Z');
  const ms = new Date(rawTime).getTime();
  if (isNaN(ms)) return true;
  return getSessionType(Math.floor(ms / 1000), ticker) === 'RTH';
}

/**
 * Authoritative wall-clock RTH gate for INTRADAY constituent bars (e.g. the
 * 1-minute replay tape) that feed a daily (1D) aggregation.
 *
 * Session labels on candle rows are advisory: the tick lake's candle endpoint
 * historically omitted the session column and clients defaulted missing labels
 * to REG, which let pre/post-market minute bars leak into daily OHLCV. This is
 * the same authoritative check used for raw ticks (isRthTick): UTC-listed
 * assets trade around the clock (getSessionType returns RTH for every
 * timestamp), while equity bars must fall inside 09:30-16:00 America/New_York.
 *
 * Do NOT use this on already-aggregated daily bars — their anchor timestamps
 * (UTC midnight/noon) sit outside the equity wall-clock window by design; those
 * go through isRthBar's daily branch instead.
 */
export function isRthIntradayBar(bar: { time: string }, ticker?: string): boolean {
  const rawTime = bar.time.includes('T') ? bar.time : bar.time.replace(' ', 'T') + (bar.time.includes('Z') ? '' : 'Z');
  const ms = new Date(rawTime).getTime();
  if (isNaN(ms)) return true;
  return getSessionType(Math.floor(ms / 1000), ticker) === 'RTH';
}

/**
 * Determines if a tick belongs to Regular Trading Hours (RTH).
 */
export function isRthTick(tick: { time: string | number; session?: string; symbol?: string }, ticker?: string): boolean {
  if (tick.session) {
    const s = tick.session.toUpperCase();
    if (s.includes('PRE') || s.includes('POST') || s.includes('ETH') || s === 'OTHER') {
      return false;
    }
    if (s === 'REG' || s === 'RTH' || s.includes('REG')) {
      return true;
    }
  }

  let ms: number;
  if (typeof tick.time === 'number') {
    ms = tick.time < 1e11 ? tick.time * 1000 : tick.time;
  } else {
    const rawTime = tick.time.includes('T') ? tick.time : tick.time.replace(' ', 'T') + (tick.time.includes('Z') ? '' : 'Z');
    ms = new Date(rawTime).getTime();
  }

  if (isNaN(ms)) return true;
  return getSessionType(Math.floor(ms / 1000), tick.symbol || ticker) === 'RTH';
}

/**
 * Returns yesterday's calendar date formatted as YYYY-MM-DD in the specified time zone (defaults to America/New_York).
 * An optional referenceDate parameter can be provided (defaults to new Date()).
 */
export function getYesterdayDate(timeZone: string = 'America/New_York', referenceDate?: Date): string {
  const now = referenceDate || new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  const day = parts.find((p) => p.type === 'day')!.value;
  const dateObj = new Date(`${year}-${month}-${day}T12:00:00Z`);
  dateObj.setUTCDate(dateObj.getUTCDate() - 1);
  return dateObj.toISOString().slice(0, 10);
}

