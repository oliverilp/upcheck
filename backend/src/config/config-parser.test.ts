import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { formatStatusSet, statusSetContains } from './app-config.ts'
import { ConfigError, parseConfig } from './config-parser.ts'

const exampleYaml = readFileSync(
  new URL('../../../app/config.example.yaml', import.meta.url),
  'utf8',
)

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
    const endpoint = config.endpoints[0]!
    expect(endpoint).toMatchObject({ method: 'GET', timeoutMs: 10_000, keyword: '' })
    expect(formatStatusSet(endpoint.expectedStatus)).toBe('200-399')
    expect(config.endpoint('immich')?.name).toBe('Immich')
    expect(config.endpoint('nope')).toBeUndefined()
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
    expect(config.thresholds).toEqual({ failure: 3, recovery: 2 })
    expect(config.alerting.notifiers).toEqual(['telegram', 'discord'])
    const endpoint = config.endpoints[0]!
    expect(endpoint).toMatchObject({ method: 'HEAD', timeoutMs: 2500 })
    expect(formatStatusSet(endpoint.expectedStatus)).toBe('200, 204, 300-308')
    for (const [code, want] of [
      [200, true],
      [204, true],
      [301, true],
      [308, true],
      [201, false],
      [309, false],
    ] as const) {
      expect(statusSetContains(endpoint.expectedStatus, code), `code ${code}`).toBe(want)
    }
  })

  it('reports every problem at once', () => {
    const parse = () =>
      parseConfig(`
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
    expect(parse).toThrow(ConfigError)
    let message = ''
    try {
      parse()
    } catch (error) {
      message = (error as Error).message
    }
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
    expect(message.startsWith('invalid config:\n')).toBe(true)
  })

  it('rejects unknown keys', () => {
    expect(() =>
      parseConfig(`
endpoints:
  - id: a
    name: A
    group: G
    url: https://example.com
    expected_status: [200]
`),
    ).toThrow(/expected_status/)
  })

  it.each([
    ['an empty list', 'endpoints: []\n'],
    ['no key', 'alerting:\n  failureThreshold: 2\n'],
  ])('requires endpoints (%s)', (_, yaml) => {
    expect(() => parseConfig(yaml)).toThrow(/at least one endpoint/)
  })

  it('limits the endpoint count', () => {
    const lines = Array.from(
      { length: 51 },
      (_, i) => `  - {id: e${i}, name: E, group: G, url: 'https://example.com'}`,
    )
    expect(() => parseConfig(`endpoints:\n${lines.join('\n')}\n`)).toThrow(/at most 50 endpoints/)
  })

  it('rejects malformed YAML and an empty document', () => {
    expect(() => parseConfig('endpoints: [\n')).toThrow(ConfigError)
    expect(() => parseConfig('')).toThrow(ConfigError)
  })

  it('accepts the committed example', () => {
    expect(exampleYaml).toContain('endpoints:')
    expect(parseConfig(exampleYaml).endpoints.length).toBeGreaterThan(0)
  })
})
