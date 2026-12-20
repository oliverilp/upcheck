import type { Site, StatusSnapshot } from '@upcheck/contract'

import type { Config } from '../config/index.ts'
import { newState, type EndpointState } from '../domain/index.ts'
import { toRfc3339, type EpochSeconds } from '../shared/index.ts'

/**
 * status.json from the endpoints' states, in config order. An endpoint without a state is
 * unknown; one without checks in the last 24 hours has uptime 0.
 */
export function buildSnapshot(
  config: Config,
  states: ReadonlyMap<string, EndpointState>,
  uptime24h: ReadonlyMap<string, number>,
  generatedAt: EpochSeconds,
): StatusSnapshot {
  const endpoints = config.endpoints.map((endpoint) => {
    const state = states.get(endpoint.id) ?? newState(endpoint.id, generatedAt)
    return {
      id: endpoint.id,
      name: endpoint.name,
      group: endpoint.group,
      status: state.status,
      since: toRfc3339(state.since),
      lastCheckedAt: toRfc3339(state.lastCheckedAt),
      latencyMs: state.status === 'unknown' ? 0 : state.lastLatencyMs,
      uptime24h: uptime24h.get(endpoint.id) ?? 0,
    }
  })
  const down = endpoints.filter((e) => e.status === 'down').length
  return {
    generatedAt: toRfc3339(generatedAt),
    overall: down === 0 ? 'operational' : down === endpoints.length ? 'outage' : 'degraded',
    site: siteOf(config.site),
    endpoints,
  }
}

/** The branding status.json publishes; a page without a logo gets null. */
export function siteOf({ title, description, logoUrl }: Config['site']): Site {
  return { title, description, logoUrl: logoUrl === '' ? null : logoUrl }
}
