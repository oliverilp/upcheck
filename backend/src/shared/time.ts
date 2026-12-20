// Time in the backend is Unix time in whole seconds: the run's timestamp, the stored keys and
// the API all use it. JavaScript Dates appear only at the edges (the clock and formatting).

/** Unix time in whole seconds (UTC). */
export type EpochSeconds = number

/** Durations in seconds. */
export const MINUTE = 60
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** A clock. Production passes `() => new Date()`; tests pass a fixed time. */
export type Clock = () => Date

/** The whole second a Date falls in (rounded down). */
export function toEpochSeconds(date: Date): EpochSeconds {
  return Math.floor(date.getTime() / 1000)
}

/** RFC 3339 in UTC with whole seconds, the wire format of every timestamp: `2026-12-20T10:30:15Z`. */
export function toRfc3339(seconds: EpochSeconds): string {
  return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z')
}

/** a mod b, never negative. */
export function mod(a: number, b: number): number {
  return ((a % b) + b) % b
}

/** The start of the UTC hour that contains `seconds`. */
export function startOfHour(seconds: EpochSeconds): EpochSeconds {
  return seconds - mod(seconds, HOUR)
}

/** The start of the UTC day that contains `seconds`. */
export function startOfDay(seconds: EpochSeconds): EpochSeconds {
  return seconds - mod(seconds, DAY)
}

/** The UTC date as YYYY-MM-DD. */
export function utcDate(seconds: EpochSeconds): string {
  return toRfc3339(seconds).slice(0, 10)
}

/** The start of a YYYY-MM-DD UTC day, or undefined if `date` isn't one. */
export function parseUtcDate(date: string): EpochSeconds | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(ms) || utcDate(ms / 1000) !== date) return undefined
  return ms / 1000
}
