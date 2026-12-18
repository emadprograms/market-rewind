/**
 * Cached `Intl.DateTimeFormat` instances.
 *
 * `Date#toLocaleString(locale, options)` (and the Date/Time variants) construct a new
 * `Intl.DateTimeFormat` on every call, which is the expensive part (locale + time-zone data
 * resolution). These run on hot paths -- the playback bar clock every frame, lightweight-charts'
 * axis/crosshair formatters on every repaint of every chart, and each Time & Sales row -- so the
 * formatter is built once per (locale, options) and reused. Output is identical: the Date methods
 * use a DateTimeFormat with the same locale and options internally.
 */
const cache = new Map<string, Intl.DateTimeFormat>();

export function getDateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + '|' + JSON.stringify(options);
  let fmt = cache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    cache.set(key, fmt);
  }
  return fmt;
}

/**
 * Equivalent of `new Date(ms).toLocaleString(locale, options)` when `options` names at least one
 * date or time component (as every call site here does), or of `toLocaleDateString(locale, { timeZone })`
 * when it names none (both then default to year/month/day).
 */
export function formatDate(ms: number | Date, locale: string, options: Intl.DateTimeFormatOptions): string {
  return getDateTimeFormat(locale, options).format(ms);
}
