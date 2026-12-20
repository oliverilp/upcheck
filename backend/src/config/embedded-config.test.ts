import { describe, expect, it } from 'vitest'

import { ConfigError } from './config-parser.ts'
import { loadEmbeddedConfig } from './embedded-config.ts'

describe('loadEmbeddedConfig', () => {
  it('names the example and `task setup` when config.yaml was not embedded', () => {
    expect(() => loadEmbeddedConfig(null)).toThrow(ConfigError)
    expect(() => loadEmbeddedConfig(null)).toThrow(
      /config\.yaml.*config\.example\.yaml.*task setup/s,
    )
  })

  it('parses the embedded text', () => {
    const yaml = 'endpoints:\n  - {id: a, name: A, group: G, url: "https://a.example.com"}\n'
    expect(loadEmbeddedConfig(yaml).endpoints.map((endpoint) => endpoint.id)).toEqual(['a'])
  })
})
