import { Injectable, NotFoundException } from '@nestjs/common'
import type { Incident as IncidentJson, IncidentsResponse } from '@upcheck/contract'

import { AppConfig } from '../../config/app-config.ts'
import type { Incident } from '../../domain/monitor.ts'
import { SECOND_MS, toRfc3339 } from '../../domain/time.ts'
import { StoreReader } from '../../store/store-reader.ts'

/** The latest incidents, newest first: of every endpoint, or of one. */
@Injectable()
export class IncidentsService {
  constructor(
    private readonly config: AppConfig,
    private readonly store: StoreReader,
  ) {}

  async incidents(endpointId: string | undefined, limit: number): Promise<IncidentsResponse> {
    if (endpointId !== undefined && !this.config.endpoint(endpointId)) {
      throw new NotFoundException(`unknown endpoint ${endpointId}`)
    }
    const incidents = await this.store.incidents(endpointId, limit)
    return { incidents: incidents.map(toJson) }
  }
}

/** endedAt and durationSec are null while the incident lasts. */
function toJson({ endpointId, startedAt, endedAt, reason }: Incident): IncidentJson {
  return {
    endpointId,
    startedAt: toRfc3339(startedAt),
    endedAt: endedAt && toRfc3339(endedAt),
    durationSec: endedAt && (endedAt.getTime() - startedAt.getTime()) / SECOND_MS,
    reason,
  }
}
