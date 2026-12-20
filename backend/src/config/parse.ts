import { parse as parseYaml } from 'yaml'
import type { z } from 'zod'

import { errorMessage } from '../shared/index.ts'

import { configSchema } from './schema.ts'
import type { Config } from './types.ts'

/** config.yaml is invalid. The message lists every problem, one per line. */
export class ConfigError extends Error {
  override name = 'ConfigError'
}

/**
 * Parses config.yaml: decodes it strictly (unknown keys are errors), applies defaults and
 * validates everything, reporting every problem at once.
 */
export function parseConfig(yamlText: string): Config {
  let document: unknown
  try {
    document = parseYaml(yamlText)
  } catch (error) {
    throw new ConfigError(`invalid config: ${errorMessage(error)}`)
  }
  const result = configSchema.safeParse(document ?? {})
  if (!result.success) {
    throw new ConfigError(
      `invalid config:\n${formatIssues(result.error.issues, document).join('\n')}`,
    )
  }
  return result.data
}

/**
 * Formats issues the way the Go version did: "endpoints[0] (Bad_ID): name: is required".
 * Rule messages already start with their field; shape errors get their path in front.
 */
function formatIssues(issues: readonly z.core.$ZodIssue[], document: unknown): string[] {
  const ids = endpointIds(document)
  return issues
    .map((issue) => ({ issue, order: issueOrder(issue.path) }))
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    .map(({ issue }) => {
      const [first, index, ...rest] = issue.path
      if (first === 'endpoints' && typeof index === 'number') {
        const id = ids[index] ?? ''
        const field = rest.length > 0 ? `${formatPath(rest)}: ` : ''
        return `endpoints[${index}] (${id === '' ? 'no id' : id}): ${field}${issue.message}`
      }
      return issue.path.length > 0 ? `${formatPath(issue.path)}: ${issue.message}` : issue.message
    })
}

/** Go's order: site, alerting, the endpoint count, then each endpoint in turn. */
function issueOrder(path: readonly PropertyKey[]): [number, number] {
  const [first, index] = path
  if (first === 'endpoints') return [1, typeof index === 'number' ? index : -1]
  return [0, 0]
}

function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((key, i) => (typeof key === 'number' ? `[${key}]` : `${i > 0 ? '.' : ''}${String(key)}`))
    .join('')
}

function endpointIds(document: unknown): string[] {
  if (typeof document !== 'object' || document === null || !('endpoints' in document)) return []
  const { endpoints } = document
  if (!Array.isArray(endpoints)) return []
  return endpoints.map((endpoint: unknown) => {
    const id: unknown =
      typeof endpoint === 'object' && endpoint !== null && 'id' in endpoint ? endpoint.id : ''
    return typeof id === 'string' || typeof id === 'number' ? String(id) : ''
  })
}
