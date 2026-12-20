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
  - id: website
    name: Website
    group: Public
    url: https://www.example.com/
`)
    expect(config.alerting).toEqual({ failureThreshold: 2, recoveryThreshold: 1, notifiers: [] })
    expect(config.site).toEqual({ url: '', title: 'upcheck', description: '', logoUrl: '' })
    const [endpoint] = config.endpoints
    expect(endpoint).toMatchObject({ method: 'GET', timeoutMs: 10_000, keyword: '' })
    expect(formatStatusRanges(endpoint?.expectedStatus ?? [])).toBe('200-399')
    expect(findEndpoint(config, 'website')?.name).toBe('Website')
    expect(findEndpoint(config, 'nope')).toBeUndefined()
  })

  it('reads every field', () => {
    const config = parseConfig(`
site:
  url: https://status.example.com/
  title: '  Example Status  '
  description: Uptime of Example's public services.
  logoUrl: /logo.svg
alerting:
  failureThreshold: 3
  recoveryThreshold: 2
  notifiers: [telegram, discord]
endpoints:
  - id: api
    name: API
    group: Public
    url: http://api.example.com/health
    method: head
    expectedStatus: [200, "204", "300-308"]
    timeout: 2500ms
`)
    expect(config.site).toEqual({
      url: 'https://status.example.com', // trailing slash trimmed
      title: 'Example Status', // trimmed
      description: "Uptime of Example's public services.",
      logoUrl: '/logo.svg',
    })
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
  title: ' '
  description: ${'x'.repeat(LIMITS.maxSiteDescription + 1)}
  logoUrl: //cdn.example.com/logo.svg
alerting:
  failureThreshold: 0
  recoveryThreshold: 11
  notifiers: [slack]
endpoints:
  - id: Bad_ID
    name: ""
    group: " "
    url: ftp://example.com
    method: POST
    expectedStatus: ["abc", 600, "399-200"]
    timeout: 20s
  - id: ok
    name: OK
    group: G
    url: https://example.com
    timeout: soon
`)
    for (const want of [
      'site.url: must be an absolute http(s) URL',
      'site.title: must be 1 to 60 characters',
      'site.description: must be at most 300 characters',
      'site.logoUrl: must be an absolute http(s) URL or a path starting with /',
      'alerting.failureThreshold: must be between 1 and 10',
      'alerting.recoveryThreshold: must be between 1 and 10',
      'alerting.notifiers[0]: Invalid option',
      'endpoints[0].id: must match',
      'endpoints[0].name: is required',
      'endpoints[0].group: is required',
      'endpoints[0].url: must be an absolute http(s) URL',
      'endpoints[0].method: must be GET or HEAD',
      'endpoints[0].expectedStatus[0]: must be a status code or a range like 200-299',
      'endpoints[0].expectedStatus[1]: must be within 100-599',
      'endpoints[0].expectedStatus[2]: must be within 100-599',
      'endpoints[0].timeout: must be between 1s and 15s',
      'endpoints[1].timeout: must be a duration like 10s or 2500ms',
    ]) {
      expect(message).toContain(want)
    }
  })

  it.each([
    ['https://cdn.example.com/logo.png', true],
    ['/logo.svg', true],
    ['logo.svg', false],
    ['javascript:alert(1)', false],
  ])('logoUrl %s is valid: %s', (logoUrl, valid) => {
    const yamlText = `site: {logoUrl: '${logoUrl}'}\nendpoints: [{id: a, name: A, group: G, url: 'https://example.com'}]\n`
    if (valid) expect(parseConfig(yamlText).site.logoUrl).toBe(logoUrl)
    else expect(configError(yamlText)).toContain('site.logoUrl')
  })

  it('limits the title length', () => {
    const yamlText = (title: string) =>
      `site: {title: '${title}'}\nendpoints: [{id: a, name: A, group: G, url: 'https://example.com'}]\n`
    expect(parseConfig(yamlText('x'.repeat(LIMITS.maxSiteTitle))).site.title).toHaveLength(60)
    expect(configError(yamlText('x'.repeat(LIMITS.maxSiteTitle + 1)))).toContain('site.title')
  })

  it('rejects a keyword on a HEAD check', () => {
    expect(
      configError(`
endpoints:
  - {id: a, name: A, group: G, url: 'https://example.com', method: HEAD, keyword: hello}
`),
    ).toContain('endpoints[0].keyword: needs method GET')
  })

  it('rejects duplicates', () => {
    const message = configError(`
alerting:
  notifiers: [telegram, telegram]
endpoints:
  - {id: a, name: A, group: G, url: 'https://example.com'}
  - {id: a, name: B, group: G, url: 'https://example.com'}
`)
    expect(message).toContain('alerting.notifiers: lists a notifier twice')
    expect(message).toContain('endpoints[1].id: "a" is already used by endpoints[0]')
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
    expect(configError(yamlText)).toContain('endpoints: must list at least one endpoint')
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
