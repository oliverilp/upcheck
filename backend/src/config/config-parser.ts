import { parse as parseYaml } from 'yaml'
import type * as z from 'zod'

import type { AppConfig } from './app-config.ts'
import { configSchema } from './config.schema.ts'

/** config.yaml is invalid. The message lists every problem, one per line. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError'
}

/**
 * Parses and validates config.yaml (strictly: unknown keys are errors), applies the defaults and
 * reports every problem at once, for example:
 *
 *     invalid config:
 *     alerting.failureThreshold: must be between 1 and 10, got 0
 *     endpoints[0] (Bad_ID): id: must match ^[a-z0-9][a-z0-9-]{0,62}$
 */
export function parseConfig(yaml: string): AppConfig {
  let document: unknown
  try {
    document = parseYaml(yaml)
  } catch (error) {
    throw new ConfigError(
      `invalid config: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const result = configSchema.safeParse(document)
  if (!result.success) {
    const problems = result.error.issues.map((issue) => describeIssue(issue, document))
    throw new ConfigError(`invalid config:\n${problems.join('\n')}`)
  }
  return result.data
}

/** "endpoints[0] (immich): timeout: must be between 1s and 15s, got 20s" */
function describeIssue(issue: z.core.$ZodIssue, document: unknown): string {
  const message =
    issue.code === 'unrecognized_keys'
      ? `unknown field ${issue.keys.map((key) => JSON.stringify(key)).join(', ')}`
      : issue.message
  const [first, second, ...rest] = issue.path
  if (first === 'endpoints' && typeof second === 'number') {
    const head = `endpoints[${second}] (${displayId(document, second)})`
    return rest.length > 0 ? `${head}: ${formatPath(rest)}: ${message}` : `${head}: ${message}`
  }
  return issue.path.length > 0 ? `${formatPath(issue.path)}: ${message}` : message
}

/** ['alerting', 'notifiers', 0] → "alerting.notifiers[0]" */
function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((key, i) => (typeof key === 'number' ? `[${key}]` : `${i > 0 ? '.' : ''}${String(key)}`))
    .join('')
}

/** The raw id of endpoints[index], as written in the file, or "no id". */
function displayId(document: unknown, index: number): string {
  const endpoints = (document as { endpoints?: unknown } | null)?.endpoints
  const endpoint: unknown = Array.isArray(endpoints) ? endpoints[index] : undefined
  const id = (endpoint as { id?: unknown } | null | undefined)?.id
  const printable = typeof id === 'string' || typeof id === 'number' || typeof id === 'boolean'
  return printable && id !== '' ? String(id) : 'no id'
}
