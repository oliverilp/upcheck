import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  createConfigReloader,
  fileConfigSource,
  ssmConfigSource,
  type ConfigSource,
  type GetParameter,
} from './index.ts'

const yamlFor = (id: string) =>
  `endpoints:\n  - {id: ${id}, name: ${id}, group: G, url: 'https://example.com'}\n`

describe('fileConfigSource', () => {
  it('reads and validates the file on every call', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'upcheck-config-')), 'config.yaml')
    await writeFile(path, yamlFor('a'))
    const load = fileConfigSource(path)
    expect((await load()).endpoints.map((e) => e.id)).toEqual(['a'])
    await writeFile(path, yamlFor('b'))
    expect((await load()).endpoints.map((e) => e.id)).toEqual(['b'])
  })

  it('says how to create a missing file', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'upcheck-config-')), 'config.yaml')
    await expect(fileConfigSource(path)()).rejects.toThrow(
      'does not exist: copy config.example.yaml to it',
    )
  })

  it('names the file in validation errors', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'upcheck-config-')), 'config.yaml')
    await writeFile(path, 'endpoints: []\n')
    await expect(fileConfigSource(path)()).rejects.toThrow(
      `${path}: invalid config:\nendpoints: must list at least one endpoint`,
    )
  })
})

describe('ssmConfigSource', () => {
  const fakeSsm = (values: Record<string, string>) => {
    const calls: Parameters<GetParameter>[0][] = []
    const getParameter: GetParameter = (input) => {
      calls.push(input)
      const value = values[input.Name]
      return value === undefined
        ? Promise.reject(new Error('ParameterNotFound'))
        : Promise.resolve({ Parameter: { Value: value } })
    }
    return { getParameter, calls }
  }

  it('reads the parameter, decrypted', async () => {
    const { getParameter, calls } = fakeSsm({ '/upcheck/config': yamlFor('a') })
    const config = await ssmConfigSource({ getParameter, name: '/upcheck/config' })()
    expect(config.endpoints.map((e) => e.id)).toEqual(['a'])
    expect(calls).toEqual([{ Name: '/upcheck/config', WithDecryption: true }])
  })

  it('names the parameter in errors', async () => {
    const { getParameter } = fakeSsm({ '/bad': 'endpoints: []\n' })
    await expect(ssmConfigSource({ getParameter, name: '/missing' })()).rejects.toThrow(
      'read SSM parameter /missing: ParameterNotFound',
    )
    await expect(ssmConfigSource({ getParameter, name: '/bad' })()).rejects.toThrow(
      'SSM parameter /bad: invalid config',
    )
  })
})

describe('createConfigReloader', () => {
  /** A source that plays a script: a YAML text to parse, or an error to throw. */
  const scripted = (steps: (string | Error)[]): ConfigSource =>
    ssmConfigSource({
      name: '/c',
      getParameter: () => {
        const step = steps.shift() ?? new Error('script ended')
        return step instanceof Error
          ? Promise.reject(step)
          : Promise.resolve({ Parameter: { Value: step } })
      },
    })

  it('keeps the last good config when a reload fails, and reports it', async () => {
    const load = createConfigReloader(
      scripted([yamlFor('a'), 'endpoints: [\n', new Error('throttled'), yamlFor('b')]),
    )
    expect((await load()).config?.endpoints[0]?.id).toBe('a')

    const broken = await load()
    expect(broken.config?.endpoints[0]?.id).toBe('a')
    expect(broken.error?.message).toMatch(/^reload config \(still using the last good one\): /)

    const unreachable = await load()
    expect(unreachable.config?.endpoints[0]?.id).toBe('a')
    expect(unreachable.error?.message).toContain('throttled')

    const fixed = await load()
    expect(fixed.error).toBeUndefined()
    expect(fixed.config?.endpoints[0]?.id).toBe('b')
  })

  it('has no config until one loads', async () => {
    const load = createConfigReloader(scripted([new Error('denied'), yamlFor('a')]))
    const first = await load()
    expect(first.config).toBeUndefined()
    expect(first.error?.message).toBe('load config: read SSM parameter /c: denied')
    expect((await load()).config?.endpoints[0]?.id).toBe('a')
  })
})
