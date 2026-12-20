import { describe, expect, it } from 'vitest'

import { HOUR } from '../../shared/index.ts'
import { CHECK_TTL } from '../types.ts'

import {
  checkFromItem,
  checkItem,
  incidentFromItem,
  incidentItems,
  stateFromItem,
  stateItem,
} from './items.ts'
import {
  HOUR_PREFIX,
  checkSK,
  daySK,
  endpointIncidentSK,
  endpointPK,
  hourSK,
  incidentSK,
  unixFromSK,
} from './keys.ts'

const t0 = Date.UTC(2026, 11, 20, 10) / 1000

describe('keys', () => {
  it('match the Go layout', () => {
    expect(endpointPK('immich')).toBe('EP#immich')
    expect(checkSK(t0)).toBe('C#1797760800')
    expect(hourSK(t0)).toBe('H#1797760800')
    expect(daySK('2026-12-20')).toBe('D#2026-12-20')
    expect(endpointIncidentSK(t0)).toBe('I#1797760800')
    expect(incidentSK(t0, 'immich')).toBe('1797760800#immich')
    expect(checkSK(42)).toBe('C#0000000042') // fixed width even for tiny values
  })

  it('sort like time', () => {
    const times = [t0, 999_999_999, t0 + 1, 5, t0 - HOUR]
    const byKey = [...times].sort((a, b) => (checkSK(a) < checkSK(b) ? -1 : 1))
    expect(byKey).toEqual([...times].sort((a, b) => a - b))
  })

  it('parse the time back', () => {
    expect(unixFromSK('H#1797760800', HOUR_PREFIX)).toBe(t0)
    expect(unixFromSK('H#17977x', HOUR_PREFIX)).toBe(0)
  })
})

describe('items', () => {
  it('round-trip', () => {
    const check = {
      endpointId: 'a',
      at: t0,
      ok: false,
      latencyMs: 1500,
      statusCode: 502,
      reason: 'HTTP 502 Bad Gateway',
    }
    const item = checkItem(check)
    expect(item.ttl).toBe(t0 + CHECK_TTL)
    expect(checkFromItem(item, 'a')).toEqual(check)

    const state = {
      endpointId: 'a',
      status: 'down' as const,
      since: t0,
      lastOk: false,
      streak: 4,
      streakSince: t0,
      lastCheckedAt: t0 + 180,
      lastLatencyMs: 10_000,
      lastReason: 'Timed out after 10s',
    }
    expect(stateFromItem(stateItem(state))).toEqual(state)

    const incident = {
      endpointId: 'a',
      startedAt: t0,
      endedAt: t0 + HOUR,
      reason: 'Connection refused',
    }
    const [global, perEndpoint] = incidentItems(incident)
    expect([global.PK, global.SK, perEndpoint.PK, perEndpoint.SK]).toEqual([
      'INC',
      '1797760800#a',
      'EP#a',
      'I#1797760800',
    ])
    expect(incidentFromItem(global)).toEqual(incident)
    expect(incidentFromItem(perEndpoint)).toEqual(incident)
  })

  it('leave empty optional attributes out, like the Go version', () => {
    expect(
      checkItem({ endpointId: 'a', at: t0, ok: true, latencyMs: 1, statusCode: 200, reason: '' }),
    ).not.toHaveProperty('error')
    const [global] = incidentItems({ endpointId: 'a', startedAt: t0, reason: 'x' })
    expect(global).not.toHaveProperty('endedAt')
  })
})
