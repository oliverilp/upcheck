const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Uptime as a percentage, floored to two decimals so 99.999% never reads as 100%.
 * Only a perfect 1 shows as "100%".
 */
export function formatUptime(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined) return 'No data'
  if (ratio >= 1) return '100%'
  const floored = Math.floor(Math.max(0, ratio) * 10_000) / 100
  return `${floored.toFixed(2)}%`
}

/** "45 ms", or "1.2 s" from one second up. */
export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

/** Two most significant units: "0s", "59s", "1m", "1h 5m", "2d 3h". null means still ongoing. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Ongoing'
  const total = Math.max(0, Math.floor(seconds))
  const d = Math.floor(total / 86_400)
  const h = Math.floor((total % 86_400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  if (m > 0) return `${m}m`
  return `${s}s`
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** Compact relative time: "just now", "20 s ago", "3 min ago", "5 h ago", "2 days ago". */
export function formatRelative(date: string | number | Date, now: number): string {
  const diff = now - new Date(date).getTime()
  if (!Number.isFinite(diff) || diff < 5 * SECOND) return 'just now' // includes the future
  if (diff < MINUTE) return `${Math.floor(diff / SECOND)} s ago`
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`
  const days = Math.floor(diff / DAY)
  if (days < 60) return `${plural(days, 'day')} ago`
  const months = Math.floor(days / 30)
  if (months < 24) return `${plural(months, 'month')} ago`
  return `${plural(Math.floor(days / 365), 'year')} ago`
}

interface AbsoluteOptions {
  locale?: string
  timeZone?: string
}

/** Absolute local date and time, with the time zone: "20 Dec 2026, 14:03 GMT+2". */
export function formatAbsolute(
  date: string | number | Date,
  options: AbsoluteOptions = {},
): string {
  // dateStyle/timeStyle can't be combined with timeZoneName, so spell the fields out.
  return new Intl.DateTimeFormat(options.locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: options.timeZone,
    timeZoneName: 'short',
  }).format(new Date(date))
}

/** Short absolute date, no time: "20 Dec 2026". */
export function formatDate(date: string | number | Date, options: AbsoluteOptions = {}): string {
  return new Intl.DateTimeFormat(options.locale, {
    dateStyle: 'medium',
    timeZone: options.timeZone,
  }).format(new Date(date))
}

/**
 * Parses "YYYY-MM-DD" by hand as a UTC day. `new Date('2026-12-20')` is also UTC, but
 * formatting it in local time shifts it a day west of Greenwich; this never does.
 */
export function parseUtcDay(day: string): Date {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** "Sun, 20 Dec 2026" for a "YYYY-MM-DD" UTC day, whatever the visitor's time zone. */
export function formatUtcDay(day: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parseUtcDay(day))
}
