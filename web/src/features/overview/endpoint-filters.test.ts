import type { EndpointSummary } from '@upcheck/contract'
import { describe, expect, it } from 'vitest'

import { buildGroups, compareEndpoints, summarize } from '@/features/overview/endpoint-filters'

const base = {
  since: '2026-12-20T00:00:00Z',
  lastCheckedAt: '2026-12-20T12:00:00Z',
  latencyMs: 10,
  uptime24h: 1,
}
const e = (id: string, group: string, status: EndpointSummary['status'], uptime24h = 1) =>
  ({
    ...base,
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    group,
    status,
    uptime24h,
  }) satisfies EndpointSummary

const endpoints = [
  e('zulu', 'Public', 'up'),
  e('alpha', 'Public', 'down'),
  e('mike', 'Infrastructure', 'unknown'),
  e('bravo', 'Infrastructure', 'up', 0.99),
  e('kilo', 'Apps', 'up'),
]

const names = (groups: ReturnType<typeof buildGroups>) =>
  groups.map((g) => [g.name, g.endpoints.map((x) => x.id)])

describe('buildGroups', () => {
  it('groups and sorts by name, groups A→Z', () => {
    expect(names(buildGroups(endpoints, { filter: 'all', sort: 'name' }))).toEqual([
      ['Apps', ['kilo']],
      ['Infrastructure', ['bravo', 'mike']],
      ['Public', ['alpha', 'zulu']],
    ])
  })

  it('sorts by status: down, unknown, up; groups with problems first', () => {
    expect(names(buildGroups(endpoints, { filter: 'all', sort: 'status' }))).toEqual([
      ['Public', ['alpha', 'zulu']],
      ['Infrastructure', ['mike', 'bravo']],
      ['Apps', ['kilo']],
    ])
  })

  it('filters down and unstable, dropping empty groups', () => {
    expect(names(buildGroups(endpoints, { filter: 'down', sort: 'name' }))).toEqual([
      ['Public', ['alpha']],
    ])
    expect(names(buildGroups(endpoints, { filter: 'unstable', sort: 'name' }))).toEqual([
      ['Infrastructure', ['bravo']],
    ])
  })

  it('searches name, group and id, case-insensitively', () => {
    expect(names(buildGroups(endpoints, { q: 'PUB', filter: 'all', sort: 'name' }))).toEqual([
      ['Public', ['alpha', 'zulu']],
    ])
    expect(buildGroups(endpoints, { q: 'nothing', filter: 'all', sort: 'name' })).toEqual([])
  })

  it('summarises the whole group, whatever the filters', () => {
    const [infra] = buildGroups(endpoints, { q: 'bravo', filter: 'all', sort: 'name' })
    expect(infra?.summary).toEqual({ total: 2, up: 1, down: 0, unknown: 1, unstable: 1 })
  })
})

describe('compareEndpoints / summarize', () => {
  it('ties on status fall back to name', () => {
    const sorted = [e('b', 'G', 'up'), e('a', 'G', 'up'), e('c', 'G', 'down')].sort(
      compareEndpoints('status'),
    )
    expect(sorted.map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
  it('counts statuses', () => {
    expect(summarize(endpoints)).toEqual({ total: 5, up: 3, down: 1, unknown: 1, unstable: 1 })
  })
})
