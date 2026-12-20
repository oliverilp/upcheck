import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The configuration both backends embed: your endpoints (gitignored). */
export const CONFIG_FILE = fileURLToPath(new URL('../../app/config.yaml', import.meta.url))

const MODULE_ID = 'virtual:upcheck-config'
const RESOLVED_ID = `\0${MODULE_ID}`

/**
 * Embeds app/config.yaml into the bundle at build time, like Go's `go:embed`: the module
 * `virtual:upcheck-config` exports the file's text, or null when it doesn't exist, so a fresh
 * clone still builds and the programs fail at startup with a helpful message instead.
 *
 * It is a Rollup-style plugin, so the same one works in Rolldown (the bundles) and in Vitest.
 */
export function embeddedConfig(file = CONFIG_FILE) {
  return {
    name: 'upcheck:embedded-config',
    resolveId(source: string) {
      return source === MODULE_ID ? RESOLVED_ID : null
    },
    load(this: { addWatchFile(path: string): void }, id: string) {
      if (id !== RESOLVED_ID) {
        return null
      }
      this.addWatchFile(file)
      const yaml = existsSync(file) ? readFileSync(file, 'utf8') : null
      return `export default ${JSON.stringify(yaml)}`
    },
  }
}
