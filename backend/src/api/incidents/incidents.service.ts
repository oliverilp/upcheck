import { Injectable } from '@nestjs/common'
import type { Incident as IncidentJson, IncidentsResponse } from '@upcheck/contract'

import type { Incident } from '../../domain/monitor.ts'
import { SECOND_MS, toRfc3339, truncateToSecond } from '../../domain/time.ts'
import { StoreReader } from '../../store/store-reader.ts'

/** The latest incidents, newest first: of every endpoint, or of one. */
@Injectable()
export class IncidentsService {
  constructor(private readonly store: StoreReader) {}

  async incidents(endpointId: string | undefined, limit: number): Promise<IncidentsResponse> {
    const incidents = await this.store.incidents(endpointId, limit)
    return { incidents: incidents.map(toJson) }
  }
}

/** endedAt and durationSec (whole seconds) are null while the incident lasts. */
function toJson(incident: Incident): IncidentJson {
  const startedAt = truncateToSecond(incident.startedAt)
  const endedAt = incident.endedAt && truncateToSecond(incident.endedAt)
  return {
    endpointId: incident.endpointId,
    startedAt: toRfc3339(startedAt),
    endedAt: endedAt ? toRfc3339(endedAt) : null,
    durationSec: endedAt ? Math.trunc((endedAt.getTime() - startedAt.getTime()) / SECOND_MS) : null,
    reason: incident.reason,
  }
}
