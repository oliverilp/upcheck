import { parse as parseYaml } from 'yaml'
import * as z from 'zod'

import type { AppConfig } from './app-config.ts'
import { configSchema } from './config.schema.ts'

/** config.yaml is invalid. The message lists every problem. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError'
}

/**
 * Parses and validates config.yaml (strictly: unknown keys are errors) and applies the defaults.
 * A problem reads like:
 *
 *     invalid config.yaml:
 *     ✖ must be a duration from 1s to 15s, like 10s
 *       → at endpoints[0].timeout
 */
export function parseConfig(yaml: string): AppConfig {
  let document: unknown
  try {
    document = parseYaml(yaml) ?? {} // an empty file has no settings
  } catch (error) {
    throw new ConfigError(
      `invalid config.yaml: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const result = configSchema.safeParse(document)
  if (!result.success) {
    throw new ConfigError(`invalid config.yaml:\n${z.prettifyError(result.error)}`)
  }
  return result.data
}
