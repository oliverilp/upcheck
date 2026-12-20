import { describe, expect, it } from 'vitest'

import { evaluate } from './flap-protection.ts'
import {
  incidentDurationMs,
  newState,
  opensIncident,
  type CheckResult,
  type State,
  type Status,
  type Thresholds,
  type Transition,
} from './monitor.ts'
import { MINUTE_MS, SECOND_MS } from './time.ts'

const t0 = new Date('2026-12-20T10:00:00Z')
const at = (minute: number) => new Date(t0.getTime() + minute * MINUTE_MS)

/** Feeds outcomes (true = ok) one minute apart; returns the final state and every transition. */
function run(start: State, thresholds: Thresholds, outcomes: boolean[]) {
  let state = start
  const transitions: Transition[] = []
  outcomes.forEach((ok, i) => {
    const result: CheckResult = ok
      ? { endpointId: 'ep', at: at(i), ok, latencyMs: 120, statusCode: 200, reason: '' }
      : {
          endpointId: 'ep',
          at: at(i),
          ok,
          latencyMs: 120,
          statusCode: 503,
          reason: 'HTTP 503 Service Unavailable',
        }
    const evaluation = evaluate(state, result, thresholds)
    state = evaluation.state
    if (evaluation.transition) {
      transitions.push(evaluation.transition)
    }
  })
  return { state, transitions }
}

const th: Thresholds = { failure: 2, recovery: 1 }
const fresh = newState('ep', at(-1))
const up: State = {
  ...fresh,
  status: 'up',
  since: at(-60),
  lastOk: true,
  streak: 30,
  streakSince: at(-60),
}
const down: State = {
  ...fresh,
  status: 'down',
  since: at(-10),
  lastOk: false,
  streak: 9,
  streakSince: at(-10),
}

function goingDown(from: Status, minute: number): Transition {
  return {
    endpointId: 'ep',
    from,
    to: 'down',
    at: at(minute),
    incidentStart: at(minute),
    reason: 'HTTP 503 Service Unavailable',
  }
}

describe('evaluate (flap protection)', () => {
  it.each<{
    name: string
    start: State
    thresholds?: Thresholds
    outcomes: boolean[]
    status: Status
    since: Date
    transitions?: Transition[]
  }>([
    { name: 'unknown to up is silent', start: fresh, outcomes: [true], status: 'up', since: at(0) },
    {
      name: 'unknown stays unknown below the failure threshold',
      start: fresh,
      outcomes: [false],
      status: 'unknown',
      since: at(-1),
    },
    {
      name: 'unknown to down after F failures',
      start: fresh,
      outcomes: [false, false],
      status: 'down',
      since: at(0),
      transitions: [goingDown('unknown', 0)],
    },
    {
      name: 'up to down after F failures, since the first failure',
      start: up,
      outcomes: [true, false, false, false],
      status: 'down',
      since: at(1),
      transitions: [goingDown('up', 1)],
    },
    {
      name: 'down to up after R successes closes the incident',
      start: down,
      thresholds: { failure: 2, recovery: 2 },
      outcomes: [false, true, true],
      status: 'up',
      since: at(1),
      transitions: [
        { endpointId: 'ep', from: 'down', to: 'up', at: at(1), incidentStart: at(-10), reason: '' },
      ],
    },
    {
      name: 'flapping never transitions',
      start: up,
      outcomes: [false, true, false, true, false, true],
      status: 'up',
      since: at(-60),
    },
    {
      name: 'no second transition while still down',
      start: up,
      outcomes: [false, false, false, false, false],
      status: 'down',
      since: at(0),
      transitions: [goingDown('up', 0)],
    },
    {
      name: 'a full outage and recovery',
      start: up,
      outcomes: [false, false, true, true],
      status: 'up',
      since: at(2),
      transitions: [
        goingDown('up', 0),
        { endpointId: 'ep', from: 'down', to: 'up', at: at(2), incidentStart: at(0), reason: '' },
      ],
    },
    {
      name: 'threshold 1 goes down at once',
      start: up,
      thresholds: { failure: 1, recovery: 1 },
      outcomes: [false],
      status: 'down',
      since: at(0),
      transitions: [goingDown('up', 0)],
    },
  ])('$name', ({ start, thresholds = th, outcomes, status, since, transitions = [] }) => {
    const result = run(start, thresholds, outcomes)
    expect(result.state.status).toBe(status)
    expect(result.state.since).toEqual(since)
    expect(result.transitions).toEqual(transitions)
  })

  it('tracks the last check', () => {
    const { state } = evaluate(
      newState('ep', at(0)),
      {
        endpointId: 'ep',
        at: at(1),
        ok: false,
        latencyMs: 3000,
        statusCode: 0,
        reason: 'Timed out after 3s',
      },
      th,
    )
    expect(state).toMatchObject({
      lastCheckedAt: at(1),
      lastLatencyMs: 3000,
      lastReason: 'Timed out after 3s',
      streak: 1,
      streakSince: at(1),
      lastOk: false,
    })
  })
})

describe('transitions', () => {
  it('know whether they open an incident and how long it lasted', () => {
    const closing: Transition = {
      endpointId: 'ep',
      from: 'down',
      to: 'up',
      at: at(5),
      incidentStart: at(1),
      reason: '',
    }
    expect(opensIncident(closing)).toBe(false)
    expect(incidentDurationMs(closing)).toBe(4 * MINUTE_MS)

    const opening = goingDown('up', 1)
    expect(opensIncident(opening)).toBe(true)
    expect(incidentDurationMs(opening)).toBe(0)
    expect(SECOND_MS).toBe(1000)
  })
})
