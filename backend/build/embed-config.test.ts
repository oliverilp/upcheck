import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { readConfigFile } from './embed-config.ts'

describe('readConfigFile', () => {
  it('names the example and the setup task when config.yaml is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upcheck-config-'))
    const read = readConfigFile(join(dir, 'config.yaml'))
    await expect(read).rejects.toThrow('config.yaml')
    await expect(read).rejects.toThrow('config.example.yaml')
    await expect(read).rejects.toThrow('task be:setup')
  })

  it('returns the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upcheck-config-'))
    await writeFile(join(dir, 'config.yaml'), 'x: 1\n')
    await expect(readConfigFile(join(dir, 'config.yaml'))).resolves.toBe('x: 1\n')
  })
})
