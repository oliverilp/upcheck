import type { HistoryRange } from '@upcheck/contract'

// Axis ticks and point labels in the viewer's locale and time zone. Wider ranges drop the
// clock time, because one point then covers an hour (7d, 30d) or two days (1y).

const TICK_OPTIONS: Record<HistoryRange, Intl.DateTimeFormatOptions> = {
  '24h': { hour: '2-digit', minute: '2-digit' },
  '7d': { weekday: 'short', day: 'numeric' },
  '30d': { day: 'numeric', month: 'short' },
  '1y': { month: 'short', year: '2-digit' },
}

const POINT_OPTIONS: Record<HistoryRange, Intl.DateTimeFormatOptions> = {
  '24h': { weekday: 'short', hour: '2-digit', minute: '2-digit' },
  '7d': { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  '30d': { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  '1y': { day: 'numeric', month: 'short', year: 'numeric' },
}

const cache = new Map<string, Intl.DateTimeFormat>()

function formatter(kind: 'tick' | 'point', range: HistoryRange, locale?: string) {
  const key = `${kind}|${range}|${locale ?? ''}`
  let format = cache.get(key)
  if (!format) {
    const options = kind === 'tick' ? TICK_OPTIONS[range] : POINT_OPTIONS[range]
    format = new Intl.DateTimeFormat(locale, options)
    cache.set(key, format)
  }
  return format
}

export function formatTick(time: number, range: HistoryRange, locale?: string): string {
  return formatter('tick', range, locale).format(time)
}

export function formatPointTime(time: number | string, range: HistoryRange, locale?: string) {
  return formatter('point', range, locale).format(
    typeof time === 'string' ? Date.parse(time) : time,
  )
}

/** The `time` of the point under a Recharts tooltip (its payload is typed loosely). */
export function payloadTime(payload: readonly unknown[] | undefined): number | undefined {
  const first = payload?.[0]
  if (typeof first !== 'object' || first === null || !('payload' in first)) return undefined
  const point = first.payload
  if (typeof point !== 'object' || point === null || !('time' in point)) return undefined
  return typeof point.time === 'number' ? point.time : undefined
}

/**
 * Axis ticks on calendar boundaries in local time: every 3 hours (24h), every midnight (7d),
 * the 1st, 6th, 11th… of the month (30d), the 1st of each month (1y). Recharts drops the ones
 * that would collide on narrow screens.
 */
export function timeTicks(min: number, max: number, range: HistoryRange): number[] {
  const ticks: number[] = []
  const cursor = new Date(min)
  cursor.setMinutes(0, 0, 0)
  if (range === '24h') {
    cursor.setHours(Math.ceil(cursor.getHours() / 3) * 3)
  } else {
    cursor.setHours(0)
    if (range === '1y') cursor.setDate(1)
  }
  for (let guard = 0; guard < 400 && cursor.getTime() <= max; guard++) {
    const time = cursor.getTime()
    // 30d: the 1st, 6th … 26th (not the 31st, a day before the next 1st).
    const day = cursor.getDate()
    const keep = range !== '30d' || ((day - 1) % 5 === 0 && day !== 31)
    if (time >= min && keep) ticks.push(time)
    if (range === '24h') cursor.setHours(cursor.getHours() + 3)
    else if (range === '1y') cursor.setMonth(cursor.getMonth() + 1)
    else cursor.setDate(cursor.getDate() + 1)
  }
  return ticks
}

/** 0 and about four even steps of 1, 2 or 5 × 10ⁿ that cover `max` (0, 50, 100, 150, 200). */
export function niceTicks(max: number, intervals = 4): number[] {
  if (!(max > 0)) return [0, 1]
  const rough = max / intervals
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 5, 10].find((m) => m * magnitude >= rough) ?? 10) * magnitude
  const count = Math.ceil(max / step)
  return Array.from({ length: count + 1 }, (_, i) => i * step)
}
