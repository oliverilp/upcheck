import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { formatStatusSet, statusSetContains } from './app-config.ts'
import { ConfigError, parseConfig } from './config-parser.ts'

/** A config with one endpoint, changed by `overrides` (JSON is YAML too). */
function configWith(overrides: Record<string, unknown> = {}, rest = ''): string {
  const endpoint = { id: 'a', name: 'A', group: 'G', url: 'https://example.com', ...overrides }
  return `${rest}\nendpoints:\n  - ${JSON.stringify(endpoint)}\n`
}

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

  it.each([
    ['site:\n  url: status.example.com', 'site.url'],
    ['alerting:\n  failureThreshold: 0', 'alerting.failureThreshold'],
    ['alerting:\n  recoveryThreshold: 11', 'alerting.recoveryThreshold'],
    ['alerting:\n  notifiers: [slack]', 'alerting.notifiers[0]'],
    ['alerting:\n  notifiers: [telegram, telegram]', 'alerting.notifiers'],
  ])('rejects %j', (yaml, path) => {
    expect(() => parseConfig(configWith({}, yaml))).toThrow(`at ${path}`)
  })

  it.each([
    [{ id: 'Bad_ID' }, 'id'],
    [{ name: ' ' }, 'name'],
    [{ url: 'ftp://example.com' }, 'url'],
    [{ method: 'POST' }, 'method'],
    [{ expectedStatus: ['abc'] }, 'expectedStatus[0]'],
    [{ expectedStatus: [600] }, 'expectedStatus[0]'],
    [{ expectedStatus: ['399-200'] }, 'expectedStatus[0]'],
    [{ timeout: '20s' }, 'timeout'],
    [{ timeout: 'soon' }, 'timeout'],
    [{ method: 'HEAD', keyword: 'hello' }, 'keyword'],
  ])('rejects an endpoint with %j', (overrides, path) => {
    expect(() => parseConfig(configWith(overrides))).toThrow(`at endpoints[0].${path}`)
  })

  it('reports every problem at once', () => {
    const yaml = configWith({ id: 'Bad_ID', timeout: '20s' }, 'alerting:\n  failureThreshold: 0')
    expect(() => parseConfig(yaml)).toThrow(
      /alerting\.failureThreshold[\s\S]*endpoints\[0\]\.id[\s\S]*endpoints\[0\]\.timeout/,
    )
  })

  it('rejects two endpoints with the same id', () => {
    const endpoint = '{id: a, name: A, group: G, url: "https://example.com"}'
    expect(() => parseConfig(`endpoints:\n  - ${endpoint}\n  - ${endpoint}\n`)).toThrow(
      'every endpoint needs its own id',
    )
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

  it('treats a key with no value as missing', () => {
    const config = parseConfig(configWith({ keyword: null, timeout: null }, 'site:\nalerting:'))
    expect(config.alerting.failureThreshold).toBe(2)
    expect(config.endpoints[0]).toMatchObject({ keyword: '', timeoutMs: 10_000 })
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
