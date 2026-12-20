// Time helpers. upcheck works in UTC with whole seconds: a run's timestamp, every stored time and
// every time in the JSON contract. Dates here are always UTC instants.

export const SECOND_MS = 1000
export const MINUTE_MS = 60 * SECOND_MS
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS

/**
 * "Never": Go's zero time, 0001-01-01T00:00:00Z. A state that was never checked has this as its
 * last check, and both backends store it the same way (Unix -62135596800).
 */
export const NEVER = new Date(-62_135_596_800_000)

export function isNever(date: Date): boolean {
  return date.getTime() === NEVER.getTime()
}

/** Seconds since the Unix epoch, rounded down. */
export function unixSeconds(date: Date): number {
  return Math.floor(date.getTime() / SECOND_MS)
}

export function fromUnixSeconds(seconds: number): Date {
  return new Date(seconds * SECOND_MS)
}

/** The same instant without its milliseconds. */
export function truncateToSecond(date: Date): Date {
  return fromUnixSeconds(unixSeconds(date))
}

export function addMs(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms)
}

/** Whole days later (or earlier, when negative). UTC days are always 24 hours long. */
export function addDays(date: Date, days: number): Date {
  return addMs(date, days * DAY_MS)
}

/** The start of the UTC hour containing date. */
export function hourStart(date: Date): Date {
  return floorTo(date, HOUR_MS)
}

/** Midnight UTC of the day containing date. */
export function dayStart(date: Date): Date {
  return floorTo(date, DAY_MS)
}

/** The UTC date of an instant as YYYY-MM-DD. */
export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Midnight UTC of a YYYY-MM-DD date, or null when the text isn't one. */
export function parseDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return null
  }
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || dayOf(date) !== day ? null : date
}

/** An instant as the JSON contract writes it: RFC 3339 in UTC, whole seconds ("2026-12-20T10:30:15Z"). */
export function toRfc3339(date: Date): string {
  return truncateToSecond(date).toISOString().replace('.000Z', 'Z')
}

/** Rounds down to a multiple of stepMs since the epoch (also before 1970). */
function floorTo(date: Date, stepMs: number): Date {
  const ms = date.getTime()
  return new Date(ms - positiveModulo(ms, stepMs))
}

/** a mod b, always in [0, b): JavaScript's % keeps the sign of a. */
export function positiveModulo(a: number, b: number): number {
  return ((a % b) + b) % b
}
