import { readFile } from 'node:fs/promises'

import type { Rolldown } from 'tsdown'

import { parseConfig, type Config } from '../src/config/index.ts'

/** The module the checker's composition roots import the whole config from. */
export const CONFIG_MODULE_ID = 'virtual:upcheck-config'
/** The module the API imports: only the endpoint ids, so its bundle holds no endpoint URL. */
export const ENDPOINT_IDS_MODULE_ID = 'virtual:upcheck-endpoint-ids'

/** What each module exports, by its resolved id. */
const modules = new Map<string, (config: Config) => unknown>([
  [`\0${CONFIG_MODULE_ID}`, (config) => config],
  [`\0${ENDPOINT_IDS_MODULE_ID}`, (config) => config.endpoints.map((e) => e.id)],
])

/**
 * Embeds config.yaml in the bundle at build time. The file is validated here, so a bundle
 * can't hold an invalid config; it becomes a plain object and the bundles need no YAML
 * parser.
 */
export function embedConfig(configPath: string): Rolldown.Plugin {
  return {
    name: 'upcheck:embed-config',
    resolveId(id) {
      return id === CONFIG_MODULE_ID || id === ENDPOINT_IDS_MODULE_ID ? `\0${id}` : null
    },
    async load(id) {
      const pick = modules.get(id)
      if (pick === undefined) return null
      this.addWatchFile(configPath)
      const config = parseConfig(await readConfigFile(configPath))
      return `export default ${JSON.stringify(pick(config))}`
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
        `backend/config.yaml is missing: copy backend/config.example.yaml to backend/config.yaml (or run \`task setup\`) and build again`,
        { cause: error },
      )
    }
    throw error
  }
}
