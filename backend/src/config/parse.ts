import { parse as parseYaml } from 'yaml'
import type { z } from 'zod'

import { errorMessage } from '../shared/index.ts'

import { configSchema } from './schema.ts'
import type { Config } from './types.ts'

/** config.yaml is invalid. The message lists every problem, one per line. */
export class ConfigError extends Error {
  override name = 'ConfigError'
}

/** Parses config.yaml: applies defaults and validates everything, reporting every problem at once. */
export function parseConfig(yamlText: string): Config {
  let document: unknown
  try {
    document = parseYaml(yamlText)
  } catch (error) {
    throw new ConfigError(`invalid config: ${errorMessage(error)}`)
  }
  const result = configSchema.safeParse(document ?? {})
  if (!result.success) {
    throw new ConfigError(`invalid config:\n${result.error.issues.map(formatIssue).join('\n')}`)
  }
  return result.data
}

/** "endpoints[0].name: is required" */
function formatIssue({ path, message }: z.core.$ZodIssue): string {
  if (path.length === 0) return message
  const where = path
    .map((key) => (typeof key === 'number' ? `[${key}]` : `.${String(key)}`))
    .join('')
    .replace(/^\./, '')
  return `${where}: ${message}`
}
