import type { DailyUptime } from '@upcheck/contract'

import { parseUtcDay } from '@/lib/format'

const DAY_MS = 86_400_000

/**
 * Uptime over the last `count` daily values, weighting each day by its checks. The API gives
 * only a ratio per day, so a full day counts 1 and today (UTC) counts the part that has
 * passed: a 40-minute outage just after midnight must not read as a whole day down.
 */
export function periodUptime(
  days: readonly DailyUptime[],
  count: number,
  now: number = Date.now(),
): number | null {
  let weighted = 0
  let total = 0
  for (const day of days.slice(-count)) {
    if (day.uptime === null) continue
    const elapsed = (now - parseUtcDay(day.date).getTime()) / DAY_MS
    const weight = Math.min(1, Math.max(elapsed, 1 / 1440))
    weighted += day.uptime * weight
    total += weight
  }
  return total === 0 ? null : weighted / total
}
