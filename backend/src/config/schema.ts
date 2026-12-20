import { z } from 'zod'

import { parseDuration } from '../shared/index.ts'

import {
  DEFAULT_SITE_TITLE,
  ENDPOINT_ID_PATTERN,
  LIMITS,
  NOTIFIER_NAMES,
  type Config,
  type StatusRange,
} from './types.ts'

// config.yaml as a zod schema: defaults, validation and the conversion into Config in one
// place. Unknown keys are errors, so a typo doesn't silently fall back to a default.

const httpUrl = z.url({ protocol: /^https?$/, error: 'must be an absolute http(s) URL' })

const required = z.string().trim().min(1, 'is required')

const siteTitleError = `must be 1 to ${LIMITS.maxSiteTitle} characters`
const logoUrlError = 'must be an absolute http(s) URL or a path starting with /'

const threshold = (fallback: number) =>
  z
    .int()
    .min(1, `must be between 1 and ${LIMITS.maxThreshold}`)
    .max(LIMITS.maxThreshold, `must be between 1 and ${LIMITS.maxThreshold}`)
    .default(fallback)

const statusRangeError = 'must be a status code or a range like 200-299'

/** 200, "204" or "200-299". */
const statusRange = z
  .union([z.int(), z.string().regex(/^\d+(-\d+)?$/, statusRangeError)], statusRangeError)
  .transform((value): StatusRange => {
    const [min = 0, max = min] = String(value).split('-').map(Number)
    return { min, max }
  })
  .refine(({ min, max }) => min >= 100 && max <= 599 && min <= max, 'must be within 100-599')

/** "10s" or "2500ms", in milliseconds. */
const timeout = z
  .string()
  .default(`${LIMITS.defaultTimeoutMs}ms`)
  .transform((text, ctx) => {
    const ms = parseDuration(text)
    if (ms !== undefined) return ms
    ctx.addIssue({ code: 'custom', message: 'must be a duration like 10s or 2500ms' })
    return z.NEVER
  })
  .refine(
    (ms) => ms >= LIMITS.minTimeoutMs && ms <= LIMITS.maxTimeoutMs,
    `must be between ${LIMITS.minTimeoutMs / 1000}s and ${LIMITS.maxTimeoutMs / 1000}s`,
  )

const endpointSchema = z
  .strictObject({
    id: z.string().regex(ENDPOINT_ID_PATTERN, `must match ${ENDPOINT_ID_PATTERN.source}`),
    name: required,
    group: required,
    url: httpUrl,
    method: z
      .string()
      .toUpperCase()
      .pipe(z.enum(['GET', 'HEAD'], 'must be GET or HEAD'))
      .default('GET'),
    timeout,
    expectedStatus: z
      .array(statusRange)
      .min(1)
      .default([{ min: 200, max: 399 }]),
    keyword: z.string().default(''),
  })
  .refine((endpoint) => endpoint.keyword === '' || endpoint.method === 'GET', {
    error: 'needs method GET (a HEAD response has no body)',
    path: ['keyword'],
  })
  .transform(({ timeout, ...endpoint }) => ({ ...endpoint, timeoutMs: timeout }))

/** The document of config.yaml, parsed into a validated Config. */
export const configSchema: z.ZodType<Config> = z.strictObject({
  site: z
    .strictObject({
      url: httpUrl.transform((url) => url.replace(/\/+$/, '')).default(''),
      title: z
        .string()
        .trim()
        .min(1, siteTitleError)
        .max(LIMITS.maxSiteTitle, siteTitleError)
        .default(DEFAULT_SITE_TITLE),
      description: z
        .string()
        .trim()
        .max(LIMITS.maxSiteDescription, `must be at most ${LIMITS.maxSiteDescription} characters`)
        .default(''),
      // A path is served by the same site; "//host" would be another host's.
      logoUrl: z.union([httpUrl, z.string().regex(/^\/(?!\/)/)], logoUrlError).default(''),
    })
    .prefault({}),
  alerting: z
    .strictObject({
      failureThreshold: threshold(LIMITS.defaultFailureThreshold),
      recoveryThreshold: threshold(LIMITS.defaultRecoveryThreshold),
      notifiers: z
        .array(z.enum(NOTIFIER_NAMES))
        .refine((names) => new Set(names).size === names.length, 'lists a notifier twice')
        .default([]),
    })
    .prefault({}),
  endpoints: z
    .array(endpointSchema, 'must list at least one endpoint')
    .min(1, 'must list at least one endpoint')
    .max(LIMITS.maxEndpoints, `at most ${LIMITS.maxEndpoints} endpoints are supported`)
    .superRefine((endpoints, ctx) => {
      endpoints.forEach(({ id }, i) => {
        const first = endpoints.findIndex((other) => other.id === id)
        if (first < i) {
          ctx.addIssue({
            code: 'custom',
            message: `"${id}" is already used by endpoints[${first}]`,
            path: [i, 'id'],
          })
        }
      })
    }),
})
