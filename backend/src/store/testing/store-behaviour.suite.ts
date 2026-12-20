import { type TestContext, describe, it } from 'vitest'

import type { CheckResult, Incident, State, Status, Transition } from '../../domain/monitor.ts'
import type { Rollup } from '../../domain/rollup.ts'
import { HOUR_MS, MINUTE_MS, addDays, addMs, toRfc3339 } from '../../domain/time.ts'
import { IncidentMismatchError } from '../incident-mismatch.error.ts'
import type { Store } from '../store.ts'
import type { Bulk } from '../store.types.ts'

/** Returns a new, empty store for one test. */
export type StoreFactory = (context: TestContext) => Store | Promise<Store>

/** A whole-second UTC time on an hour boundary that every test builds on. */
export const BASE = new Date('2026-12-20T10:00:00Z')

const at = (ms: number) => addMs(BASE, ms)

/**
 * The behaviour every Store must have. The in-memory store runs it in the unit tests and the
 * DynamoDB store in the integration tests, so the fake can't drift from the real thing.
 */
export function describeStoreBehaviour(name: string, newStore: StoreFactory): void {
  describe.concurrent(name, () => {
    it('adds checks up into hourly and daily rollups', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const first = await record(store, check('a', at(MINUTE_MS), true, 100))
      expect(first).toEqual({ total: 1, up: 1, latencySumMs: 100 })

      const hour = await record(
        store,
        check('a', at(2 * MINUTE_MS), false, 10_000),
        check('a', at(3 * MINUTE_MS), true, 150),
      )
      const want: Rollup = { total: 3, up: 2, latencySumMs: 250 }
      expect(hour).toEqual(want)
      expect(await store.hourlyRollups('a', BASE, BASE)).toEqual([{ start: BASE, rollup: want }])
      expect(await store.dailyRollups('a', '2026-12-20', '2026-12-20')).toEqual([
        { date: '2026-12-20', rollup: want },
      ])
    })

    it('returns the checks in a range, oldest first', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const checks = [0, 1, 2, 3, 4].map((i) => check('a', at(i * MINUTE_MS), i !== 2, 100 + i))
      await record(store, ...checks)
      expect(await store.checks('a', at(MINUTE_MS), at(3 * MINUTE_MS))).toEqual(checks.slice(1, 4))
    })

    it('returns the hourly rollups in a range', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      for (const hour of [0, 1, 2, 3]) {
        await record(store, check('a', at(hour * HOUR_MS + 30 * MINUTE_MS), true, 100))
      }
      const rollups = await store.hourlyRollups('a', at(HOUR_MS), at(2 * HOUR_MS))
      expect(rollups.map((rollup) => rollup.start)).toEqual([at(HOUR_MS), at(2 * HOUR_MS)])
    })

    it('returns the daily rollups in a range', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      for (const day of [0, 1, 2, 3]) {
        await record(store, check('a', addDays(BASE, day), day !== 1, 100))
      }
      expect(await store.dailyRollups('a', '2026-12-21', '2026-12-22')).toEqual([
        { date: '2026-12-21', rollup: { total: 1, up: 0, latencySumMs: 0 } },
        { date: '2026-12-22', rollup: { total: 1, up: 1, latencySumMs: 100 } },
      ])
    })

    it('keeps endpoints apart', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      await record(store, check('a', BASE, true, 1), check('ab', BASE, false, 1))
      const checks = await store.checks('a', BASE, BASE)
      expect(checks).toHaveLength(1)
      expect(checks[0]?.ok).toBe(true)
      expect(await store.hourlyRollups('b', BASE, at(HOUR_MS))).toEqual([])
    })

    it('saves and overwrites states', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const a = state('a', 'up', BASE)
      const b = { ...state('b', 'down', at(MINUTE_MS)), lastReason: 'Connection refused' }
      await store.saveState(a)
      await store.saveState(b)
      expect(await store.states()).toEqual(
        new Map([
          ['a', a],
          ['b', b],
        ]),
      )

      await store.saveState({ ...a, streak: 4 })
      expect((await store.states()).get('a')?.streak).toBe(4)
    })

    it('opens and closes an incident with a transition', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const start = at(5 * MINUTE_MS)
      await store.saveTransition(state('a', 'down', start), {
        endpointId: 'a',
        from: 'up',
        to: 'down',
        at: start,
        incidentStart: start,
        reason: 'Timed out after 10s',
      })
      const open: Incident = {
        endpointId: 'a',
        startedAt: start,
        endedAt: null,
        reason: 'Timed out after 10s',
      }
      expect(await store.incidents(undefined, 10)).toEqual([open])
      expect(await store.incidents('a', 10)).toEqual([open])
      expect((await store.states()).get('a')?.status).toBe('down')

      const end = addMs(start, 290_000)
      await store.saveTransition(state('a', 'up', end), {
        endpointId: 'a',
        from: 'down',
        to: 'up',
        at: end,
        incidentStart: start,
        reason: '',
      })
      const closed: Incident = { ...open, endedAt: end }
      expect(await store.incidents(undefined, 10)).toEqual([closed])
      expect(await store.incidents('a', 10)).toEqual([closed])
      expect((await store.states()).get('a')?.status).toBe('up')
    })

    it('returns incidents newest first', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      await openIncident(store, 'a', BASE)
      await openIncident(store, 'b', at(HOUR_MS))
      await openIncident(store, 'a', at(2 * HOUR_MS))
      await openIncident(store, 'c', at(2 * HOUR_MS)) // the same second as a's: ordered by id, descending

      const ids = (incidents: Incident[]) =>
        incidents.map(
          (incident) => `${incident.endpointId}@${toRfc3339(incident.startedAt).slice(11, 13)}`,
        )
      expect(ids(await store.incidents(undefined, 3))).toEqual(['c@12', 'a@12', 'b@11'])
      expect(ids(await store.incidents('a', 10))).toEqual(['a@12', 'a@10'])
      expect(ids(await store.incidents('a', 1))).toEqual(['a@12'])
    })

    it('saves the state but reports a mismatch when closing a missing incident', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const transition: Transition = {
        endpointId: 'a',
        from: 'down',
        to: 'up',
        at: BASE,
        incidentStart: at(-HOUR_MS),
        reason: '',
      }
      await expect(store.saveTransition(state('a', 'up', BASE), transition)).rejects.toBeInstanceOf(
        IncidentMismatchError,
      )
      expect((await store.states()).get('a')?.status).toBe('up')
      expect(await store.incidents(undefined, 10)).toEqual([])
    })

    it('saves the state but reports a mismatch when opening an incident twice', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      await openIncident(store, 'a', BASE)
      const transition: Transition = {
        endpointId: 'a',
        from: 'up',
        to: 'down',
        at: BASE,
        incidentStart: BASE,
        reason: 'other',
      }
      await expect(
        store.saveTransition({ ...state('a', 'down', BASE), streak: 7 }, transition),
      ).rejects.toBeInstanceOf(IncidentMismatchError)
      expect((await store.states()).get('a')?.streak).toBe(7)
      const incidents = await store.incidents('a', 10)
      expect(incidents.map((incident) => incident.reason)).toEqual(['HTTP 502 Bad Gateway'])
    })

    it('retires an endpoint: deletes its state and closes its incident', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      await openIncident(store, 'gone', BASE)
      await store.saveState(state('old', 'up', BASE))
      const states = await store.states()
      const retiredAt = at(HOUR_MS)
      for (const id of ['gone', 'old']) {
        await store.retire(states.get(id)!, retiredAt)
      }
      expect(await store.states()).toEqual(new Map())
      const incidents = await store.incidents('gone', 10)
      expect(incidents.map((incident) => incident.endedAt)).toEqual([retiredAt])
      const all = await store.incidents(undefined, 10)
      expect(all.map((incident) => incident.endedAt)).toEqual([retiredAt])
    })

    it('loads every kind of record', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      const bulk = {
        checks: [check('a', BASE, true, 42), check('a', at(MINUTE_MS), false, 7)],
        hourly: { a: [{ start: BASE, rollup: { total: 60, up: 59, latencySumMs: 5900 } }] },
        daily: {
          a: [{ date: '2026-12-19', rollup: { total: 1440, up: 1400, latencySumMs: 140_000 } }],
        },
        states: [state('a', 'up', BASE)],
        incidents: [
          {
            endpointId: 'a',
            startedAt: at(-2 * HOUR_MS),
            endedAt: at(-HOUR_MS),
            reason: 'Connection refused',
          },
        ],
      } satisfies Bulk
      await store.load(bulk)

      expect(await store.checks('a', BASE, at(HOUR_MS))).toEqual(bulk.checks)
      expect(await store.hourlyRollups('a', BASE, BASE)).toEqual(bulk.hourly.a)
      expect(await store.dailyRollups('a', '2026-12-19', '2026-12-19')).toEqual(bulk.daily.a)
      expect((await store.states()).get('a')).toEqual(bulk.states[0])
      expect(await store.incidents(undefined, 5)).toEqual(bulk.incidents)
      expect(await store.incidents('a', 5)).toEqual(bulk.incidents)
    })

    it('returns empty results for an unknown endpoint', async (context) => {
      const { expect } = context
      const store = await newStore(context)
      expect(await store.checks('none', BASE, BASE)).toEqual([])
      expect(await store.hourlyRollups('none', BASE, BASE)).toEqual([])
      expect(await store.dailyRollups('none', '2026-01-01', '2026-12-31')).toEqual([])
      expect(await store.incidents(undefined, 5)).toEqual([])
      expect(await store.states()).toEqual(new Map())
    })
  })
}

function check(endpointId: string, at: Date, ok: boolean, latencyMs: number): CheckResult {
  return ok
    ? { endpointId, at, ok, latencyMs, statusCode: 200, reason: '' }
    : { endpointId, at, ok, latencyMs, statusCode: 503, reason: 'HTTP 503 Service Unavailable' }
}

/** Records the checks one after another and returns the hour's rollup after the last. */
async function record(store: Store, ...checks: CheckResult[]): Promise<Rollup | undefined> {
  let last: Rollup | undefined
  for (const result of checks) {
    last = await store.recordCheck(result)
  }
  return last
}

function state(endpointId: string, status: Status, since: Date): State {
  return {
    endpointId,
    status,
    since,
    lastOk: status !== 'down',
    streak: 3,
    streakSince: since,
    lastCheckedAt: addMs(since, 2 * MINUTE_MS),
    lastLatencyMs: 123,
    lastReason: '',
  }
}

async function openIncident(store: Store, endpointId: string, start: Date): Promise<void> {
  await store.saveTransition(state(endpointId, 'down', start), {
    endpointId,
    from: 'up',
    to: 'down',
    at: start,
    incidentStart: start,
    reason: 'HTTP 502 Bad Gateway',
  })
}
