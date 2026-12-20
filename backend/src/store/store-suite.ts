import { describe, expect, it } from 'vitest'

import type { CheckResult, EndpointState, Incident, Status, Transition } from '../domain/index.ts'
import { DAY, HOUR, MINUTE, toRfc3339, type EpochSeconds } from '../shared/index.ts'

import { IncidentMismatchError, type Bulk, type Store } from './types.ts'

// The behaviour every Store must pass. The memory store runs it in the unit tests and the
// DynamoDB store in the integration tests, so the fake can't drift from the real thing.

/** A whole-second UTC time on an hour boundary that every test builds on: 2026-12-20 10:00. */
export const BASE: EpochSeconds = Date.UTC(2026, 11, 20, 10) / 1000

function check(endpointId: string, at: EpochSeconds, ok: boolean, latencyMs: number): CheckResult {
  return ok
    ? { endpointId, at, ok, latencyMs, statusCode: 200, reason: '' }
    : { endpointId, at, ok, latencyMs, statusCode: 503, reason: 'HTTP 503 Service Unavailable' }
}

function state(endpointId: string, status: Status, since: EpochSeconds): EndpointState {
  return {
    endpointId,
    status,
    since,
    lastOk: status !== 'down',
    streak: 3,
    streakSince: since,
    lastCheckedAt: since + 2 * MINUTE,
    lastLatencyMs: 123,
    lastReason: '',
  }
}

async function record(store: Store, ...results: CheckResult[]) {
  let last
  for (const result of results) last = await store.recordCheck(result)
  return last
}

async function openIncident(store: Store, endpointId: string, start: EpochSeconds) {
  const transition: Transition = {
    endpointId,
    from: 'up',
    to: 'down',
    at: start,
    incidentStart: start,
    reason: 'HTTP 502 Bad Gateway',
  }
  await store.saveTransition(state(endpointId, 'down', start), transition)
}

/** Runs the suite; `newStore` returns a new, empty store for each test. */
export function storeSuite(newStore: () => Promise<Store> | Store): void {
  describe.concurrent('store behaviour', () => {
    it('adds checks up into rollups', async () => {
      const store = await newStore()
      expect(await record(store, check('a', BASE + MINUTE, true, 100))).toEqual({
        total: 1,
        up: 1,
        latencySumMs: 100,
      })
      const hour = await record(
        store,
        check('a', BASE + 2 * MINUTE, false, 10_000),
        check('a', BASE + 3 * MINUTE, true, 150),
      )
      const want = { total: 3, up: 2, latencySumMs: 250 }
      expect(hour).toEqual(want)
      expect(await store.hourlyRollups('a', BASE, BASE)).toEqual([{ start: BASE, ...want }])
      expect(await store.dailyRollups('a', '2026-12-20', '2026-12-20')).toEqual([
        { date: '2026-12-20', ...want },
      ])
    })

    it('reads checks in a range, oldest first', async () => {
      const store = await newStore()
      const results = Array.from({ length: 5 }, (_, i) =>
        check('a', BASE + i * MINUTE, i !== 2, 100 + i),
      )
      await record(store, ...results)
      expect(await store.checks('a', BASE + MINUTE, BASE + 3 * MINUTE)).toEqual(results.slice(1, 4))
    })

    it('reads hourly rollups in a range', async () => {
      const store = await newStore()
      for (let h = 0; h < 4; h++)
        await record(store, check('a', BASE + h * HOUR + 30 * MINUTE, true, 100))
      const got = await store.hourlyRollups('a', BASE + HOUR, BASE + 2 * HOUR)
      expect(got.map((r) => r.start)).toEqual([BASE + HOUR, BASE + 2 * HOUR])
    })

    it('reads daily rollups in a range', async () => {
      const store = await newStore()
      for (let d = 0; d < 4; d++) await record(store, check('a', BASE + d * DAY, d !== 1, 100))
      expect(await store.dailyRollups('a', '2026-12-21', '2026-12-22')).toEqual([
        { date: '2026-12-21', total: 1, up: 0, latencySumMs: 0 },
        { date: '2026-12-22', total: 1, up: 1, latencySumMs: 100 },
      ])
    })

    it('keeps endpoints apart', async () => {
      const store = await newStore()
      await record(store, check('a', BASE, true, 1), check('ab', BASE, false, 1))
      const checks = await store.checks('a', BASE, BASE)
      expect(checks).toHaveLength(1)
      expect(checks[0]?.ok).toBe(true)
      expect(await store.hourlyRollups('b', BASE, BASE + HOUR)).toEqual([])
    })

    it('round-trips states', async () => {
      const store = await newStore()
      const a = state('a', 'up', BASE)
      const b = { ...state('b', 'down', BASE + MINUTE), lastReason: 'Connection refused' }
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

    it('lists the endpoint ids with a state, sorted', async () => {
      const store = await newStore()
      expect(await store.endpointIds()).toEqual([])
      for (const id of ['web', 'api', 'docs']) await store.saveState(state(id, 'up', BASE))
      expect(await store.endpointIds()).toEqual(['api', 'docs', 'web'])
      await store.retire(state('docs', 'up', BASE), BASE + HOUR)
      expect(await store.endpointIds()).toEqual(['api', 'web'])
    })

    it('opens and closes an incident with a transition', async () => {
      const store = await newStore()
      const start = BASE + 5 * MINUTE
      await store.saveTransition(state('a', 'down', start), {
        endpointId: 'a',
        from: 'up',
        to: 'down',
        at: start,
        incidentStart: start,
        reason: 'Timed out after 10s',
      })
      const open: Incident = { endpointId: 'a', startedAt: start, reason: 'Timed out after 10s' }
      for (const endpointId of [undefined, 'a']) {
        expect(await store.incidents({ endpointId, limit: 10 })).toEqual([open])
      }
      expect((await store.states()).get('a')?.status).toBe('down')

      const end = start + 290
      await store.saveTransition(state('a', 'up', end), {
        endpointId: 'a',
        from: 'down',
        to: 'up',
        at: end,
        incidentStart: start,
        reason: '',
      })
      for (const endpointId of [undefined, 'a']) {
        expect(await store.incidents({ endpointId, limit: 10 })).toEqual([
          { ...open, endedAt: end },
        ])
      }
      expect((await store.states()).get('a')?.status).toBe('up')
    })

    it('keeps the alert of a saved transition until it is cleared', async () => {
      const store = await newStore()
      const down: Transition = {
        endpointId: 'a',
        from: 'up',
        to: 'down',
        at: BASE,
        incidentStart: BASE,
        reason: 'Connection refused',
      }
      const up: Transition = {
        endpointId: 'a',
        from: 'down',
        to: 'up',
        at: BASE + HOUR,
        incidentStart: BASE,
        reason: '',
      }
      await store.saveTransition(state('a', 'down', BASE), down)
      await store.saveTransition(state('a', 'up', BASE + HOUR), up)
      expect(await store.pendingAlerts()).toEqual([down, up])
      await store.clearAlert(down)
      await store.clearAlert(down) // already gone: fine
      expect(await store.pendingAlerts()).toEqual([up])
    })

    it('closes an incident only once', async () => {
      const store = await newStore()
      await openIncident(store, 'a', BASE)
      const closing = (end: EpochSeconds) =>
        store.saveTransition(state('a', 'up', end), {
          endpointId: 'a',
          from: 'down',
          to: 'up',
          at: end,
          incidentStart: BASE,
          reason: '',
        })
      await closing(BASE + HOUR)
      // An overlapping run saw the same recovery: it must not close the incident again.
      await expect(closing(BASE + HOUR + MINUTE)).rejects.toBeInstanceOf(IncidentMismatchError)
      const incidents = await store.incidents({ endpointId: 'a', limit: 10 })
      expect(incidents.map((i) => i.endedAt)).toEqual([BASE + HOUR])
      expect((await store.pendingAlerts()).map((a) => `${a.to}@${a.at - BASE}`)).toEqual([
        'down@0',
        `up@${HOUR}`,
      ])
    })

    it('lists incidents newest first', async () => {
      const store = await newStore()
      await openIncident(store, 'a', BASE)
      await openIncident(store, 'b', BASE + HOUR)
      await openIncident(store, 'a', BASE + 2 * HOUR)
      await openIncident(store, 'c', BASE + 2 * HOUR) // the same second as a's: ordered by id, descending
      const ids = (incidents: Incident[]) =>
        incidents.map((i) => `${i.endpointId}@${toRfc3339(i.startedAt).slice(11, 13)}`)
      expect(ids(await store.incidents({ limit: 3 }))).toEqual(['c@12', 'a@12', 'b@11'])
      expect(ids(await store.incidents({ endpointId: 'a', limit: 10 }))).toEqual(['a@12', 'a@10'])
      expect(ids(await store.incidents({ endpointId: 'a', limit: 1 }))).toEqual(['a@12'])
    })

    it('saves the state when the incident to close is missing', async () => {
      const store = await newStore()
      const closing = store.saveTransition(state('a', 'up', BASE), {
        endpointId: 'a',
        from: 'down',
        to: 'up',
        at: BASE,
        incidentStart: BASE - HOUR,
        reason: '',
      })
      await expect(closing).rejects.toBeInstanceOf(IncidentMismatchError)
      expect((await store.states()).get('a')?.status).toBe('up')
      expect(await store.incidents({ limit: 10 })).toEqual([])
      expect(await store.pendingAlerts()).toEqual([])
    })

    it('saves the state when the incident to open exists', async () => {
      const store = await newStore()
      await openIncident(store, 'a', BASE)
      const opening = store.saveTransition(
        { ...state('a', 'down', BASE), streak: 7 },
        { endpointId: 'a', from: 'up', to: 'down', at: BASE, incidentStart: BASE, reason: 'other' },
      )
      await expect(opening).rejects.toBeInstanceOf(IncidentMismatchError)
      expect((await store.states()).get('a')?.streak).toBe(7)
      const incidents = await store.incidents({ endpointId: 'a', limit: 10 })
      expect(incidents.map((i) => i.reason)).toEqual(['HTTP 502 Bad Gateway'])
    })

    it('retires: closes the incident and deletes the state', async () => {
      const store = await newStore()
      await openIncident(store, 'gone', BASE)
      await store.saveState(state('old', 'up', BASE))
      const states = await store.states()
      const at = BASE + HOUR
      for (const id of ['gone', 'old']) {
        const saved = states.get(id)
        if (!saved) throw new Error(`no state ${id}`)
        await store.retire(saved, at)
      }
      expect(await store.states()).toEqual(new Map())
      expect(
        (await store.incidents({ endpointId: 'gone', limit: 10 })).map((i) => i.endedAt),
      ).toEqual([at])
      expect((await store.incidents({ limit: 10 })).map((i) => i.endedAt)).toEqual([at])
    })

    it('loads every kind of record', async () => {
      const store = await newStore()
      const bulk: Bulk = {
        checks: [check('a', BASE, true, 42), check('a', BASE + MINUTE, false, 7)],
        hourly: new Map([['a', [{ start: BASE, total: 60, up: 59, latencySumMs: 5900 }]]]),
        daily: new Map([
          ['a', [{ date: '2026-12-19', total: 1440, up: 1400, latencySumMs: 140_000 }]],
        ]),
        states: [state('a', 'up', BASE)],
        incidents: [
          {
            endpointId: 'a',
            startedAt: BASE - 2 * HOUR,
            endedAt: BASE - HOUR,
            reason: 'Connection refused',
          },
        ],
      }
      await store.load(bulk)
      expect(await store.checks('a', BASE, BASE + HOUR)).toEqual(bulk.checks)
      expect(await store.hourlyRollups('a', BASE, BASE)).toEqual(bulk.hourly.get('a'))
      expect(await store.dailyRollups('a', '2026-12-19', '2026-12-19')).toEqual(bulk.daily.get('a'))
      expect((await store.states()).get('a')).toEqual(bulk.states[0])
      for (const endpointId of [undefined, 'a']) {
        expect(await store.incidents({ endpointId, limit: 5 })).toEqual(bulk.incidents)
      }
    })

    it('reads nothing as empty', async () => {
      const store = await newStore()
      expect(await store.checks('none', BASE, BASE)).toEqual([])
      expect(await store.hourlyRollups('none', BASE, BASE)).toEqual([])
      expect(await store.dailyRollups('none', '2026-01-01', '2026-12-31')).toEqual([])
      expect(await store.incidents({ limit: 5 })).toEqual([])
      expect(await store.states()).toEqual(new Map())
      expect(await store.pendingAlerts()).toEqual([])
    })
  })
}
