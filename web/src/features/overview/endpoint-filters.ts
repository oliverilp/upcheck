import type { EndpointSummary } from '@upcheck/contract'

import type { Filter, Sort } from '@/lib/search'
import { STATUS_RANK } from '@/lib/status'

/** Up right now, but not for all of the last 24 hours. */
export function isUnstable(endpoint: EndpointSummary): boolean {
  return endpoint.status === 'up' && endpoint.uptime24h < 1
}

export function matchesFilter(endpoint: EndpointSummary, filter: Filter): boolean {
  if (filter === 'down') return endpoint.status === 'down'
  if (filter === 'unstable') return isUnstable(endpoint)
  return true
}

export function matchesQuery(endpoint: EndpointSummary, query: string | undefined): boolean {
  if (!query) return true
  const needle = query.toLocaleLowerCase()
  return [endpoint.name, endpoint.group, endpoint.id].some((value) =>
    value.toLocaleLowerCase().includes(needle),
  )
}

const byName = (a: EndpointSummary, b: EndpointSummary) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })

/** name: A→Z. status: down, then unknown, then up; A→Z within each. */
export function compareEndpoints(sort: Sort) {
  return (a: EndpointSummary, b: EndpointSummary) =>
    sort === 'status' ? STATUS_RANK[a.status] - STATUS_RANK[b.status] || byName(a, b) : byName(a, b)
}

export interface GroupSummary {
  total: number
  up: number
  down: number
  unknown: number
  unstable: number
}

export function summarize(endpoints: readonly EndpointSummary[]): GroupSummary {
  const summary: GroupSummary = { total: endpoints.length, up: 0, down: 0, unknown: 0, unstable: 0 }
  for (const endpoint of endpoints) {
    summary[endpoint.status] += 1
    if (isUnstable(endpoint)) summary.unstable += 1
  }
  return summary
}

export interface EndpointGroup {
  name: string
  /** Summary of every endpoint in the group, whatever the filters. */
  summary: GroupSummary
  /** The endpoints that pass the search and filter, sorted. */
  endpoints: EndpointSummary[]
}

const worstRank = (summary: GroupSummary) =>
  summary.down > 0 ? STATUS_RANK.down : summary.unknown > 0 ? STATUS_RANK.unknown : STATUS_RANK.up

export const UNGROUPED = 'Other'

/**
 * Groups endpoints by `group`, applies search and filter, and sorts. Groups with no visible
 * endpoints are dropped. Sorting by name orders groups A→Z; by status, groups with problems first.
 */
export function buildGroups(
  endpoints: readonly EndpointSummary[],
  { q, filter, sort }: { q?: string | undefined; filter: Filter; sort: Sort },
): EndpointGroup[] {
  const members = new Map<string, EndpointSummary[]>()
  for (const endpoint of endpoints) {
    const name = endpoint.group.trim() || UNGROUPED
    const list = members.get(name)
    if (list) list.push(endpoint)
    else members.set(name, [endpoint])
  }

  const groups = [...members].map(([name, list]) => ({
    name,
    summary: summarize(list),
    endpoints: list
      .filter((e) => matchesFilter(e, filter) && matchesQuery(e, q))
      .sort(compareEndpoints(sort)),
  }))

  const byGroupName = (a: EndpointGroup, b: EndpointGroup) => a.name.localeCompare(b.name)
  groups.sort(
    sort === 'status'
      ? (a, b) => worstRank(a.summary) - worstRank(b.summary) || byGroupName(a, b)
      : byGroupName,
  )
  return groups.filter((group) => group.endpoints.length > 0)
}
