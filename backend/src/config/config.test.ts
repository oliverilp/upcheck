import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { findEndpoint, formatStatusRanges, LIMITS, parseConfig, statusMatches } from './index.ts'

const configError = (yamlText: string): string => {
  try {
    parseConfig(yamlText)
  } catch (error) {
    return String(error)
  }
  throw new Error('expected a ConfigError')
}

describe('parseConfig', () => {
  it('applies defaults', () => {
    const config = parseConfig(`
endpoints:
  - id: immich
    name: Immich
    group: Media
    url: https://photos.example.com/
`)
    expect(config.alerting).toEqual({ failureThreshold: 2, recoveryThreshold: 1, notifiers: [] })
    expect(config.site.url).toBe('')
    const [endpoint] = config.endpoints
    expect(endpoint).toMatchObject({ method: 'GET', timeoutMs: 10_000, keyword: '' })
    expect(formatStatusRanges(endpoint?.expectedStatus ?? [])).toBe('200-399')
    expect(findEndpoint(config, 'immich')?.name).toBe('Immich')
    expect(findEndpoint(config, 'nope')).toBeUndefined()
  })

  it('reads every field', () => {
    const config = parseConfig(`
site:
  url: https://status.example.com/
alerting:
  failureThreshold: 3
  recoveryThreshold: 2
  notifiers: [telegram, discord]
endpoints:
  - id: jellyfin
    name: Jellyfin
    group: Media
    url: http://jellyfin.example.com/health
    method: head
    expectedStatus: [200, "204", "300-308"]
    timeout: 2500ms
`)
    expect(config.site.url).toBe('https://status.example.com') // trailing slash trimmed
    expect(config.alerting).toEqual({
      failureThreshold: 3,
      recoveryThreshold: 2,
      notifiers: ['telegram', 'discord'],
    })
    const endpoint = config.endpoints[0]
    expect(endpoint).toMatchObject({ method: 'HEAD', timeoutMs: 2500 })
    const expected = endpoint?.expectedStatus ?? []
    expect(formatStatusRanges(expected)).toBe('200, 204, 300-308')
    for (const [code, want] of [
      [200, true],
      [204, true],
      [301, true],
      [308, true],
      [201, false],
      [309, false],
    ] as const) {
      expect(statusMatches(expected, code), `code ${code}`).toBe(want)
    }
  })

  it('reports every problem at once', () => {
    const message = configError(`
site:
  url: status.example.com
alerting:
  failureThreshold: 0
  recoveryThreshold: 11
  notifiers: [slack, telegram, telegram]
endpoints:
  - id: Bad_ID
    name: ""
    group: ""
    url: ftp://example.com
    method: POST
    expectedStatus: ["abc", "600", "399-200"]
    timeout: 20s
  - id: ok
    name: OK
    group: G
    url: https://example.com
    method: HEAD
    keyword: hello
    timeout: soon
  - id: ok
    name: Dup
    group: G
    url: https://example.com
`)
    for (const want of [
      'site.url: must be an absolute http(s) URL',
      'alerting.failureThreshold: must be between 1 and 10, got 0',
      'alerting.recoveryThreshold: must be between 1 and 10, got 11',
      'alerting.notifiers[0]: unknown notifier "slack"',
      'alerting.notifiers[2]: "telegram" is listed twice',
      'endpoints[0] (Bad_ID): id: must match',
      'endpoints[0] (Bad_ID): name: is required',
      'endpoints[0] (Bad_ID): group: is required',
      'endpoints[0] (Bad_ID): url: must be an absolute http(s) URL',
      'endpoints[0] (Bad_ID): method: must be GET or HEAD, got "POST"',
      'endpoints[0] (Bad_ID): expectedStatus[0]: "abc" is not a status code',
      'endpoints[0] (Bad_ID): expectedStatus[1]: "600" is outside 100-599',
      'endpoints[0] (Bad_ID): expectedStatus[2]: "399-200" has its bounds the wrong way round',
      'endpoints[0] (Bad_ID): timeout: must be between 1s and 15s, got 20s',
      'endpoints[1] (ok): keyword: needs method GET',
      'endpoints[1] (ok): timeout: "soon" is not a duration',
      'endpoints[2] (ok): id is already used by endpoints[1]',
    ]) {
      expect(message).toContain(want)
    }
  })

  it('rejects unknown keys', () => {
    expect(
      configError(`
endpoints:
  - id: a
    name: A
    group: G
    url: https://example.com
    expected_status: [200]
`),
    ).toContain('expected_status')
  })

  it.each([
    ['an empty list', 'endpoints: []\n'],
    ['no key', 'alerting:\n  failureThreshold: 2\n'],
  ])('requires endpoints (%s)', (_, yamlText) => {
    expect(configError(yamlText)).toContain('at least one endpoint')
  })

  it('limits the endpoint count', () => {
    const lines = Array.from(
      { length: LIMITS.maxEndpoints + 1 },
      (_, i) => `  - {id: e${i}, name: E, group: G, url: 'https://example.com'}`,
    )
    expect(configError(`endpoints:\n${lines.join('\n')}\n`)).toContain('at most 50 endpoints')
  })

  it('rejects malformed YAML and an empty document', () => {
    expect(configError('endpoints: [\n')).toContain('invalid config')
    expect(configError('')).toContain('invalid config')
  })

  it('accepts the example config', () => {
    const config = parseConfig(
      readFileSync(new URL('../../config.example.yaml', import.meta.url), 'utf8'),
    )
    expect(config.endpoints.length).toBeGreaterThan(0)
  })
})
