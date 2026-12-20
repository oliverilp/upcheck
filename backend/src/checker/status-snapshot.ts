import type { EndpointSummary, OverallStatus, StatusSnapshot } from '@upcheck/contract'

import type { Endpoint } from '../config/app-config.ts'
import { type State, newState } from '../domain/monitor.ts'
import { isNever, toRfc3339 } from '../domain/time.ts'

/**
 * Makes status.json from the endpoints' states, in config order. An endpoint without a state is
 * unknown; one without checks in the last 24 hours has uptime 0. Object keys are in the order of
 * the JSON fields.
 */
export function buildSnapshot(
  endpoints: readonly Endpoint[],
  states: ReadonlyMap<string, State>,
  uptime24h: ReadonlyMap<string, number>,
  generatedAt: Date,
): StatusSnapshot {
  const summaries = endpoints.map((endpoint): EndpointSummary => {
    const state = states.get(endpoint.id) ?? newState(endpoint.id, generatedAt)
    const since = toRfc3339(state.since)
    return {
      id: endpoint.id,
      name: endpoint.name,
      group: endpoint.group,
      status: state.status,
      since,
      lastCheckedAt: isNever(state.lastCheckedAt) ? since : toRfc3339(state.lastCheckedAt),
      latencyMs: state.status === 'unknown' ? 0 : Math.trunc(state.lastLatencyMs),
      uptime24h: uptime24h.get(endpoint.id) ?? 0,
    }
  })
  return {
    generatedAt: toRfc3339(generatedAt),
    overall: overallStatus(summaries),
    endpoints: summaries,
  }
}

function overallStatus(summaries: readonly EndpointSummary[]): OverallStatus {
  const down = summaries.filter((summary) => summary.status === 'down').length
  if (down === 0) {
    return 'operational'
  }
  return down === summaries.length ? 'outage' : 'degraded'
}
