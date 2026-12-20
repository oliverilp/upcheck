import * as z from 'zod'

import { parseDuration } from '../common/duration.ts'
import { SECOND_MS } from '../domain/time.ts'
import { AppConfig, NOTIFIER_NAMES, type StatusRange } from './app-config.ts'

// The rules and defaults of config.yaml. app/config.example.yaml documents the format.

/** At most 50 endpoints keep one checker run inside the table's provisioned write capacity. */
const MAX_ENDPOINTS = 50
const MIN_TIMEOUT_MS = 1 * SECOND_MS
const MAX_TIMEOUT_MS = 15 * SECOND_MS
const MAX_THRESHOLD = 10

const httpUrl = z.url({ protocol: /^https?$/, error: 'must be an absolute http(s) URL' })

const threshold = (fallback: number) => z.int().min(1).max(MAX_THRESHOLD).default(fallback)

const hasNoDuplicates = (values: readonly string[]) => new Set(values).size === values.length

/** A status code or a range: 200, "204" or "300-399". */
const statusRange = z.union([z.int(), z.string()]).transform((value, ctx): StatusRange => {
  const match = /^(\d{3})(?:-(\d{3}))?$/.exec(String(value).trim())
  const min = Number(match?.[1])
  const max = Number(match?.[2] ?? match?.[1])
  if (!match || min < 100 || max > 599 || min > max) {
    ctx.addIssue({ code: 'custom', message: 'must be a status code or a range like 200-299' })
    return z.NEVER
  }
  return { min, max }
})

/** "10s", "2500ms": from 1 to 15 seconds. */
const timeoutMs = z
  .string()
  .default('10s')
  .transform((text, ctx) => {
    const ms = parseDuration(text)
    if (ms === null || ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
      ctx.addIssue({ code: 'custom', message: 'must be a duration from 1s to 15s, like 10s' })
      return z.NEVER
    }
    return ms
  })

const endpointSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'must be lowercase letters, digits and -'),
    name: z.string().trim().min(1),
    group: z.string().trim().min(1),
    url: httpUrl,
    method: z
      .string()
      .toUpperCase()
      .pipe(z.enum(['GET', 'HEAD']))
      .default('GET'),
    expectedStatus: z
      .array(statusRange)
      .min(1)
      .default([{ min: 200, max: 399 }]),
    timeout: timeoutMs,
    keyword: z.string().default(''),
  })
  .refine((endpoint) => endpoint.keyword === '' || endpoint.method === 'GET', {
    path: ['keyword'],
    error: 'needs method GET (a HEAD response has no body)',
  })
  .transform(({ timeout, ...endpoint }) => ({ ...endpoint, timeoutMs: timeout }))

/** config.yaml: known keys only, defaults applied. Parses into an AppConfig. */
export const configSchema = z
  .strictObject({
    site: z.strictObject({ url: httpUrl.optional() }).optional(),
    alerting: z
      .strictObject({
        failureThreshold: threshold(2),
        recoveryThreshold: threshold(1),
        notifiers: z
          .array(z.enum(NOTIFIER_NAMES))
          .default([])
          .refine(hasNoDuplicates, 'lists a notifier twice'),
      })
      .prefault({}),
    endpoints: z
      .array(endpointSchema)
      .min(1, 'at least one endpoint is required')
      .max(MAX_ENDPOINTS, `at most ${MAX_ENDPOINTS} endpoints are supported`)
      .refine(
        (endpoints) => hasNoDuplicates(endpoints.map((endpoint) => endpoint.id)),
        'every endpoint needs its own id',
      )
      .prefault([]),
  })
  .transform(
    (raw) =>
      new AppConfig(
        { url: (raw.site?.url ?? '').replace(/\/+$/, '') },
        raw.alerting,
        raw.endpoints,
      ),
  )
