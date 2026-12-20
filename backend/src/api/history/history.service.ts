import { Injectable, NotFoundException } from '@nestjs/common'
import type { HistoryRange, HistoryResponse } from '@upcheck/contract'

import { Clock } from '../../common/clock.ts'
import { AppConfig } from '../../config/app-config.ts'
import {
  type Bucket,
  type HistorySpec,
  bucketsFromChecks,
  downsample,
  rangeStart,
  specFor,
} from '../../domain/history-series.ts'
import { dayOf, parseDay, truncateToSecond } from '../../domain/time.ts'
import { StoreReader } from '../../store/store-reader.ts'

/**
 * A history chart of one endpoint: raw checks for 24h, hourly rollups for 7d and 30d, daily
 * rollups for 1y, bucketed into at most 300 points.
 */
@Injectable()
export class HistoryService {
  constructor(
    private readonly config: AppConfig,
    private readonly store: StoreReader,
    private readonly clock: Clock,
  ) {}

  async history(endpointId: string, range: HistoryRange): Promise<HistoryResponse> {
    if (!this.config.endpoint(endpointId)) {
      throw new NotFoundException(`unknown endpoint ${endpointId}`)
    }
    const spec = specFor(range)
    const now = truncateToSecond(this.clock.now())
    const from = rangeStart(spec, now)
    const buckets = await this.buckets(endpointId, spec, from, now)
    return {
      endpointId,
      range: spec.range,
      resolution: spec.resolution,
      points: downsample(buckets, from, spec.stepMs),
    }
  }

  private async buckets(
    endpointId: string,
    spec: HistorySpec,
    from: Date,
    now: Date,
  ): Promise<Bucket[]> {
    switch (spec.resolution) {
      case 'raw':
        return bucketsFromChecks(await this.store.checks(endpointId, from, now))
      case 'hour':
        return this.store.hourlyRollups(endpointId, from, now)
      case 'day': {
        const days = await this.store.dailyRollups(endpointId, dayOf(from), dayOf(now))
        return days.flatMap(({ date, rollup }) => {
          const start = parseDay(date)
          return start ? [{ start, rollup }] : []
        })
      }
    }
  }
}
