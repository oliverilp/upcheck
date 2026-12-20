import { readFile } from 'node:fs/promises'

import type { Rolldown } from 'tsdown'

import { parseConfig } from '../src/config/index.ts'

/** The module the composition roots import the config from. */
export const CONFIG_MODULE_ID = 'virtual:upcheck-config'
const RESOLVED_ID = `\0${CONFIG_MODULE_ID}`

/**
 * Embeds config.yaml in the bundle at build time, like the Go version's go:embed. The file
 * is validated here, so a bundle can't hold an invalid config; it becomes a plain object
 * and the bundles need no YAML parser.
 */
export function embedConfig(configPath: string): Rolldown.Plugin {
  return {
    name: 'upcheck:embed-config',
    resolveId(id) {
      return id === CONFIG_MODULE_ID ? RESOLVED_ID : null
    },
    async load(id) {
      if (id !== RESOLVED_ID) return null
      this.addWatchFile(configPath)
      const config = parseConfig(await readConfigFile(configPath))
      return `export default ${JSON.stringify(config)}`
    },
  }
}

/** Reads config.yaml; a missing file is an error that says how to create it. */
export async function readConfigFile(configPath: string): Promise<string> {
  try {
    return await readFile(configPath, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(
        `backend/config.yaml is missing: copy backend/config.example.yaml to backend/config.yaml (or run \`task be:setup\`) and build again`,
        { cause: error },
      )
    }
    throw error
  }
}
