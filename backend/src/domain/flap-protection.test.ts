import { describe, expect, it } from 'vitest'

import { evaluate, incidentDuration, newState, opensIncident } from './flap-protection.ts'
import type { EndpointState, Thresholds, Transition } from './types.ts'

const t0 = Date.UTC(2026, 11, 20, 10, 0, 0) / 1000
const at = (minute: number) => t0 + minute * 60

/** Feeds outcomes (true = ok) one minute apart; returns the final state and every transition. */
function run(start: EndpointState, thresholds: Thresholds, outcomes: boolean[]) {
  let state = start
  const transitions: Transition[] = []
  outcomes.forEach((ok, i) => {
    const result = {
      endpointId: 'ep',
      at: at(i),
      ok,
      latencyMs: 120,
      statusCode: ok ? 200 : 503,
      reason: ok ? '' : 'HTTP 503 Service Unavailable',
    }
    const evaluation = evaluate(state, result, thresholds)
    state = evaluation.state
    if (evaluation.transition) transitions.push(evaluation.transition)
  })
  return { state, transitions }
}

const REASON = 'HTTP 503 Service Unavailable'
const th: Thresholds = { failure: 2, recovery: 1 }
const fresh = newState('ep', at(-1))
const up: EndpointState = {
  ...fresh,
  status: 'up',
  since: at(-60),
  lastOk: true,
  streak: 30,
  streakSince: at(-60),
}
const down: EndpointState = {
  ...fresh,
  status: 'down',
  since: at(-10),
  lastOk: false,
  streak: 9,
  streakSince: at(-10),
}

describe('evaluate', () => {
  it.each([
    {
      name: 'unknown to up is silent',
      start: fresh,
      th,
      outcomes: [true],
      status: 'up',
      since: at(0),
      transitions: [],
    },
    {
      name: 'unknown stays unknown below the failure threshold',
      start: fresh,
      th,
      outcomes: [false],
      status: 'unknown',
      since: at(-1),
      transitions: [],
    },
    {
      name: 'unknown to down after F failures',
      start: fresh,
      th,
      outcomes: [false, false],
      status: 'down',
      since: at(0),
      transitions: [
        {
          endpointId: 'ep',
          from: 'unknown',
          to: 'down',
          at: at(0),
          incidentStart: at(0),
          reason: REASON,
        },
      ],
    },
    {
      name: 'up to down after F failures, since the first failure',
      start: up,
      th,
      outcomes: [true, false, false, false],
      status: 'down',
      since: at(1),
      transitions: [
        {
          endpointId: 'ep',
          from: 'up',
          to: 'down',
          at: at(1),
          incidentStart: at(1),
          reason: REASON,
        },
      ],
    },
    {
      name: 'down to up after R successes closes the incident',
      start: down,
      th: { failure: 2, recovery: 2 },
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
      th,
      outcomes: [false, true, false, true, false, true],
      status: 'up',
      since: at(-60),
      transitions: [],
    },
    {
      name: 'no second transition while still down',
      start: up,
      th,
      outcomes: [false, false, false, false, false],
      status: 'down',
      since: at(0),
      transitions: [
        {
          endpointId: 'ep',
          from: 'up',
          to: 'down',
          at: at(0),
          incidentStart: at(0),
          reason: REASON,
        },
      ],
    },
    {
      name: 'a full outage and recovery',
      start: up,
      th,
      outcomes: [false, false, true, true],
      status: 'up',
      since: at(2),
      transitions: [
        {
          endpointId: 'ep',
          from: 'up',
          to: 'down',
          at: at(0),
          incidentStart: at(0),
          reason: REASON,
        },
        { endpointId: 'ep', from: 'down', to: 'up', at: at(2), incidentStart: at(0), reason: '' },
      ],
    },
    {
      name: 'threshold 1 goes down at once',
      start: up,
      th: { failure: 1, recovery: 1 },
      outcomes: [false],
      status: 'down',
      since: at(0),
      transitions: [
        {
          endpointId: 'ep',
          from: 'up',
          to: 'down',
          at: at(0),
          incidentStart: at(0),
          reason: REASON,
        },
      ],
    },
  ])('$name', ({ start, th, outcomes, status, since, transitions }) => {
    const result = run(start, th, outcomes)
    expect({ status: result.state.status, since: result.state.since }).toEqual({ status, since })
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
      { failure: 2, recovery: 1 },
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
  it('measure the incident they close', () => {
    const closing: Transition = {
      endpointId: 'ep',
      from: 'down',
      to: 'up',
      at: at(5),
      incidentStart: at(1),
      reason: '',
    }
    expect(opensIncident(closing)).toBe(false)
    expect(incidentDuration(closing)).toBe(4 * 60)

    const opening: Transition = {
      endpointId: 'ep',
      from: 'up',
      to: 'down',
      at: at(1),
      incidentStart: at(1),
      reason: 'x',
    }
    expect(opensIncident(opening)).toBe(true)
    expect(incidentDuration(opening)).toBe(0)
  })
})
