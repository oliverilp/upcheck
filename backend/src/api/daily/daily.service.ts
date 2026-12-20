import { Injectable } from '@nestjs/common'
import type { DailyResponse, DailyUptime } from '@upcheck/contract'

import { Clock } from '../../common/clock.ts'
import { mapWithConcurrency } from '../../common/concurrency.ts'
import { wrapError } from '../../common/errors.ts'
import { AppConfig } from '../../config/app-config.ts'
import { round4, uptimeOf } from '../../domain/rollup.ts'
import { addDays, dayOf, dayStart } from '../../domain/time.ts'
import type { DatedRollup } from '../../store/store.types.ts'
import { StoreReader } from '../../store/store-reader.ts'

/** Parallel queries, one per endpoint. */
const READ_CONCURRENCY = 8

/** The daily uptime of every configured endpoint, for the bars under each endpoint. */
@Injectable()
export class DailyService {
  constructor(
    private readonly config: AppConfig,
    private readonly store: StoreReader,
    private readonly clock: Clock,
  ) {}

  /** The last `days` UTC days up to today, oldest first. */
  async daily(days: number): Promise<DailyResponse> {
    const today = dayStart(this.clock.now())
    const first = addDays(today, -(days - 1))
    const endpoints = await mapWithConcurrency(
      this.config.endpoints,
      READ_CONCURRENCY,
      async ({ id }) => {
        const rollups = await this.store
          .dailyRollups(id, dayOf(first), dayOf(today))
          .catch((error: unknown) => {
            throw wrapError(`daily rollups of ${id}`, error)
          })
        return { id, days: fillDays(first, days, rollups) }
      },
    )
    return { endpoints }
  }
}

/** One entry per day from `first`, oldest first: null for a day without checks. */
function fillDays(first: Date, days: number, rollups: readonly DatedRollup[]): DailyUptime[] {
  const byDate = new Map(rollups.map(({ date, rollup }) => [date, rollup]))
  return Array.from({ length: days }, (_, i) => {
    const date = dayOf(addDays(first, i))
    const rollup = byDate.get(date)
    const uptime = rollup ? uptimeOf(rollup) : null
    return { date, uptime: uptime === null ? null : round4(uptime) }
  })
}
