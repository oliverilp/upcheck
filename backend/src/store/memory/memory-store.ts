import {
  opensIncident,
  rollupOf,
  sumRollups,
  type CheckResult,
  type EndpointState,
  type Incident,
  type Rollup,
  type Transition,
} from '../../domain/index.ts'
import { startOfHour, toRfc3339, utcDate } from '../../shared/index.ts'
import { IncidentMismatchError, type DatedRollup, type Store, type TimedRollup } from '../types.ts'

/**
 * An in-memory Store for tests. It behaves like the DynamoDB store (the shared store suite
 * checks both), except that nothing expires. Each call returns a new, empty store.
 */
export function createMemoryStore(): Store {
  const checks = new Map<string, Map<number, CheckResult>>() // endpoint → second → check
  const hourly = new Map<string, Map<number, Rollup>>() // endpoint → hour start → rollup
  const daily = new Map<string, Map<string, Rollup>>() // endpoint → date → rollup
  const states = new Map<string, EndpointState>()
  const incidents = new Map<string, Map<number, Incident>>() // endpoint → start → incident
  const alerts = new Map<string, Transition>() // "<at>#<endpoint>" → alert

  return {
    states() {
      return Promise.resolve(new Map([...states].map(([id, state]) => [id, { ...state }])))
    },

    endpointIds() {
      return Promise.resolve([...states.keys()].sort())
    },

    recordCheck(result) {
      inner(checks, result.endpointId).set(result.at, { ...result })
      const add = rollupOf(result)
      const hours = inner(hourly, result.endpointId)
      const hour = startOfHour(result.at)
      const hourTotal = sumRollups(hours.get(hour) ?? zero, add)
      hours.set(hour, hourTotal)
      const days = inner(daily, result.endpointId)
      const day = utcDate(result.at)
      days.set(day, sumRollups(days.get(day) ?? zero, add))
      return Promise.resolve({ ...hourTotal })
    },

    saveState(state) {
      states.set(state.endpointId, { ...state })
      return Promise.resolve()
    },

    saveTransition(state, transition) {
      states.set(state.endpointId, { ...state })
      const byStart = inner(incidents, transition.endpointId)
      const start = transition.incidentStart
      const existing = byStart.get(start)
      const when = `${transition.endpointId} at ${toRfc3339(start)}`
      if (opensIncident(transition)) {
        if (existing)
          return Promise.reject(new IncidentMismatchError(`incident ${when} already exists`))
        byStart.set(start, {
          endpointId: transition.endpointId,
          startedAt: start,
          reason: transition.reason,
        })
      } else {
        if (existing?.endedAt !== undefined || existing === undefined)
          return Promise.reject(new IncidentMismatchError(`no open incident ${when} to close`))
        byStart.set(start, { ...existing, endedAt: transition.at })
      }
      alerts.set(alertKey(transition), { ...transition })
      return Promise.resolve()
    },

    pendingAlerts() {
      const found = [...alerts.values()].sort(
        (a, b) => a.at - b.at || (a.endpointId < b.endpointId ? -1 : 1),
      )
      return Promise.resolve(found.map((alert) => ({ ...alert })))
    },

    clearAlert(transition) {
      alerts.delete(alertKey(transition))
      return Promise.resolve()
    },

    retire(state, at) {
      states.delete(state.endpointId)
      if (state.status === 'down') {
        const byStart = inner(incidents, state.endpointId)
        const open = byStart.get(state.since)
        if (open && open.endedAt === undefined) byStart.set(state.since, { ...open, endedAt: at })
      }
      return Promise.resolve()
    },

    checks(endpointId, from, to) {
      const found = [...(checks.get(endpointId)?.values() ?? [])].filter(
        (c) => c.at >= from && c.at <= to,
      )
      return Promise.resolve(found.sort((a, b) => a.at - b.at).map((c) => ({ ...c })))
    },

    hourlyRollups(endpointId, from, to) {
      const found: TimedRollup[] = [...(hourly.get(endpointId) ?? [])]
        .filter(([start]) => start >= from && start <= to)
        .map(([start, rollup]) => ({ start, ...rollup }))
      return Promise.resolve(found.sort((a, b) => a.start - b.start))
    },

    dailyRollups(endpointId, fromDate, toDate) {
      const found: DatedRollup[] = [...(daily.get(endpointId) ?? [])]
        .filter(([date]) => date >= fromDate && date <= toDate)
        .map(([date, rollup]) => ({ date, ...rollup }))
      return Promise.resolve(found.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)))
    },

    incidents({ endpointId, limit }) {
      const found = [...incidents]
        .filter(([id]) => endpointId === undefined || id === endpointId)
        .flatMap(([, byStart]) => [...byStart.values()])
        // Newest first; ties ordered by endpoint id, descending, like the DynamoDB sort key "<start>#<id>".
        .sort(
          (a, b) =>
            b.startedAt - a.startedAt ||
            (a.endpointId < b.endpointId ? 1 : a.endpointId > b.endpointId ? -1 : 0),
        )
      return Promise.resolve(
        (limit > 0 ? found.slice(0, limit) : found).map((incident) => ({ ...incident })),
      )
    },

    load(bulk) {
      for (const check of bulk.checks) inner(checks, check.endpointId).set(check.at, { ...check })
      for (const [endpointId, rollups] of bulk.hourly) {
        for (const { start, ...rollup } of rollups) inner(hourly, endpointId).set(start, rollup)
      }
      for (const [endpointId, rollups] of bulk.daily) {
        for (const { date, ...rollup } of rollups) inner(daily, endpointId).set(date, rollup)
      }
      for (const state of bulk.states) states.set(state.endpointId, { ...state })
      for (const incident of bulk.incidents)
        inner(incidents, incident.endpointId).set(incident.startedAt, { ...incident })
      return Promise.resolve()
    },
  }
}

const zero: Rollup = { total: 0, up: 0, latencySumMs: 0 }

const alertKey = ({ at, endpointId }: Transition) => `${at}#${endpointId}`

function inner<K, V>(outer: Map<string, Map<K, V>>, key: string): Map<K, V> {
  let map = outer.get(key)
  if (!map) {
    map = new Map()
    outer.set(key, map)
  }
  return map
}
