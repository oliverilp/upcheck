import { describe, expect, it } from 'vitest'

import type { CheckResult, Incident, State } from '../../domain/monitor.ts'
import { DAY_MS, HOUR_MS, NEVER, addMs, fromUnixSeconds } from '../../domain/time.ts'
import {
  fromCheckItem,
  fromIncidentItem,
  fromStateItem,
  toCheckItem,
  toIncidentItems,
  toStateItem,
} from './items.ts'
import {
  HOUR_PREFIX,
  checkSk,
  daySk,
  endpointIncidentSk,
  endpointPk,
  hourSk,
  incidentSk,
  timeFromSk,
} from './keys.ts'

const t0 = new Date('2026-12-20T10:00:00Z')

describe('keys', () => {
  it('match the Go backend', () => {
    expect(endpointPk('immich')).toBe('EP#immich')
    expect(checkSk(t0)).toBe('C#1797760800')
    expect(hourSk(t0)).toBe('H#1797760800')
    expect(daySk('2026-12-20')).toBe('D#2026-12-20')
    expect(endpointIncidentSk(t0)).toBe('I#1797760800')
    expect(incidentSk(t0, 'immich')).toBe('1797760800#immich')
    expect(checkSk(fromUnixSeconds(42))).toBe('C#0000000042') // fixed width even for tiny values
  })

  it('sort like the times they hold', () => {
    const times = [
      t0,
      fromUnixSeconds(999_999_999),
      addMs(t0, 1000),
      fromUnixSeconds(5),
      addMs(t0, -HOUR_MS),
    ]
    const byKey = [...times].sort((a, b) => (checkSk(a) < checkSk(b) ? -1 : 1))
    const byTime = [...times].sort((a, b) => a.getTime() - b.getTime())
    expect(byKey).toEqual(byTime)
  })

  it('give back their time, or NEVER when malformed', () => {
    expect(timeFromSk('H#1797760800', HOUR_PREFIX)).toEqual(t0)
    expect(timeFromSk('H#17977x', HOUR_PREFIX)).toEqual(NEVER)
  })
})

describe('items', () => {
  it('round-trip a check, with a 14-day TTL', () => {
    const check: CheckResult = {
      endpointId: 'a',
      at: t0,
      ok: false,
      latencyMs: 1500,
      statusCode: 502,
      reason: 'HTTP 502 Bad Gateway',
    }
    const item = toCheckItem(check)
    expect(item.ttl).toBe((t0.getTime() + 14 * DAY_MS) / 1000)
    expect(fromCheckItem(item, 'a')).toEqual(check)
  })

  it('leave out the error of a passing check', () => {
    const item = toCheckItem({
      endpointId: 'a',
      at: t0,
      ok: true,
      latencyMs: 5,
      statusCode: 200,
      reason: '',
    })
    expect(item).not.toHaveProperty('error', expect.anything())
    expect(fromCheckItem(item, 'a').reason).toBe('')
  })

  it('round-trip a state', () => {
    const state: State = {
      endpointId: 'a',
      status: 'down',
      since: t0,
      lastOk: false,
      streak: 4,
      streakSince: t0,
      lastCheckedAt: addMs(t0, 180_000),
      lastLatencyMs: 10_000,
      lastReason: 'Timed out after 10s',
    }
    expect(fromStateItem(toStateItem(state))).toEqual(state)
  })

  it('round-trip a never-checked state as Go zero time', () => {
    const item = toStateItem({
      endpointId: 'a',
      status: 'unknown',
      since: t0,
      lastOk: false,
      streak: 0,
      streakSince: NEVER,
      lastCheckedAt: NEVER,
      lastLatencyMs: 0,
      lastReason: '',
    })
    expect(item.lastCheckedAt).toBe(-62_135_596_800)
    expect(fromStateItem(item).lastCheckedAt).toEqual(NEVER)
  })

  it('make two copies of an incident', () => {
    const incident: Incident = {
      endpointId: 'a',
      startedAt: t0,
      endedAt: addMs(t0, HOUR_MS),
      reason: 'Connection refused',
    }
    const [global, perEndpoint] = toIncidentItems(incident)
    expect([global.PK, global.SK, perEndpoint.PK, perEndpoint.SK]).toEqual([
      'INC',
      '1797760800#a',
      'EP#a',
      'I#1797760800',
    ])
    expect(fromIncidentItem(global)).toEqual(incident)
    expect(fromIncidentItem(perEndpoint)).toEqual(incident)
  })

  it('reject an attribute of the wrong type', () => {
    expect(() => fromStateItem({ SK: 'a', streak: '3' })).toThrow(
      'decode state: attribute streak is a string, want a number',
    )
  })
})
