import * as z from 'zod'

import { SECOND_MS } from '../domain/time.ts'
import {
  AppConfig,
  NOTIFIER_NAMES,
  type HttpMethod,
  type NotifierName,
  type StatusRange,
} from './app-config.ts'
import { formatGoDuration, parseGoDuration } from '../common/go-duration.ts'

// The rules for config.yaml, with the Go backend's messages. Every problem is reported at once, so
// the cross-field rules also run when a field already failed (`when: isObject`).

/** At most 50 endpoints keep one checker run inside the table's provisioned write capacity. */
export const MAX_ENDPOINTS = 50
export const DEFAULT_TIMEOUT_MS = 10 * SECOND_MS
export const MIN_TIMEOUT_MS = 1 * SECOND_MS
export const MAX_TIMEOUT_MS = 15 * SECOND_MS
export const DEFAULT_FAILURE_THRESHOLD = 2
export const DEFAULT_RECOVERY_THRESHOLD = 1
export const MAX_THRESHOLD = 10
export const DEFAULT_EXPECTED_STATUS: readonly StatusRange[] = [{ min: 200, max: 399 }]

export const ENDPOINT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/

/** Run a refinement whenever the value is an object, even if some of its fields failed. */
const isObject = (payload: { value: unknown }) =>
  typeof payload.value === 'object' && payload.value !== null

/** Quotes a value the way Go's %q does for ordinary text. */
const quote = (value: unknown) => JSON.stringify(value)

/** A YAML scalar read as text, as Go's decoder does for string fields: 200 → "200", missing → "". */
const text = z
  .union([z.string(), z.number(), z.boolean()])
  .nullish()
  .transform((value) => (value == null ? '' : String(value)))

const required = text
  .transform((value) => value.trim())
  .refine((value) => value !== '', 'is required')

const httpUrl = text.refine(isHttpUrl, {
  error: (issue) => `must be an absolute http(s) URL, got ${quote(issue.input)}`,
})

const threshold = (fallback: number) =>
  z
    .int('must be a whole number')
    .nullish()
    .transform((value) => value ?? fallback)
    .refine((value) => value >= 1 && value <= MAX_THRESHOLD, {
      error: (issue) => `must be between 1 and ${MAX_THRESHOLD}, got ${String(issue.input)}`,
    })

const method = text.transform((raw, ctx): HttpMethod => {
  const value = raw.trim().toUpperCase()
  if (value === '' || value === 'GET') {
    return 'GET'
  }
  if (value === 'HEAD') {
    return 'HEAD'
  }
  ctx.issues.push({ code: 'custom', input: raw, message: `must be GET or HEAD, got ${quote(raw)}` })
  return z.NEVER
})

const timeoutMs = text.transform((raw, ctx) => {
  if (raw === '') {
    return DEFAULT_TIMEOUT_MS
  }
  const ms = parseGoDuration(raw)
  if (ms === null) {
    ctx.issues.push({
      code: 'custom',
      input: raw,
      message: `${quote(raw)} is not a duration like 10s`,
    })
    return z.NEVER
  }
  if (ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
    const range = `${formatGoDuration(MIN_TIMEOUT_MS)} and ${formatGoDuration(MAX_TIMEOUT_MS)}`
    ctx.issues.push({
      code: 'custom',
      input: raw,
      message: `must be between ${range}, got ${formatGoDuration(ms)}`,
    })
    return z.NEVER
  }
  return ms
})

/** A status code or an inclusive range: 200, "204" or "300-399". */
const statusRange = text.transform((raw, ctx): StatusRange => {
  const value = raw.trim()
  const [low = '', high] = value.split(/-(.*)/s, 2)
  const min = toInt(low)
  const max = high === undefined ? min : toInt(high)
  let problem = ''
  if (min === null || max === null) {
    problem = `${quote(value)} is not a status code or a range like 200-299`
  } else if (min < 100 || max > 599) {
    problem = `${quote(value)} is outside 100-599`
  } else if (min > max) {
    problem = `${quote(value)} has its bounds the wrong way round`
  }
  if (problem || min === null || max === null) {
    ctx.issues.push({ code: 'custom', input: raw, message: problem })
    return z.NEVER
  }
  return { min, max }
})

const endpointSchema = z
  .strictObject({
    id: text.refine(
      (id) => ENDPOINT_ID_PATTERN.test(id),
      `must match ${ENDPOINT_ID_PATTERN.source}`,
    ),
    name: required,
    group: required,
    url: httpUrl,
    method,
    expectedStatus: z
      .array(statusRange)
      .nullish()
      .transform((list) => (list?.length ? list : DEFAULT_EXPECTED_STATUS)),
    timeout: timeoutMs,
    keyword: text,
  })
  .check(
    z.superRefine(
      (endpoint, ctx) => {
        if (endpoint.keyword !== '' && endpoint.method === 'HEAD') {
          ctx.addIssue({
            code: 'custom',
            path: ['keyword'],
            message: 'needs method GET (a HEAD response has no body)',
          })
        }
      },
      { when: isObject },
    ),
  )

const notifiersSchema = z
  .array(text)
  .nullish()
  .check(
    z.superRefine((names, ctx) => {
      const seen = new Set<string>()
      names?.forEach((name, index) => {
        if (!isNotifierName(name)) {
          const want = NOTIFIER_NAMES.join(' or ')
          ctx.addIssue({
            code: 'custom',
            path: [index],
            message: `unknown notifier ${quote(name)} (want ${want})`,
          })
        } else if (seen.has(name)) {
          ctx.addIssue({ code: 'custom', path: [index], message: `${quote(name)} is listed twice` })
        }
        seen.add(name)
      })
    }),
  )
  .transform((names) => [...new Set(names?.filter(isNotifierName))])

/** At least one endpoint, at most MAX_ENDPOINTS, and every id used once. */
function checkEndpointList(
  endpoints: readonly { id: unknown }[] | null | undefined,
  ctx: z.core.$RefinementCtx,
) {
  const list = endpoints ?? []
  if (list.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['endpoints'],
      message: 'at least one endpoint is required',
    })
  } else if (list.length > MAX_ENDPOINTS) {
    const message = `at most ${MAX_ENDPOINTS} endpoints are supported, got ${list.length}`
    ctx.addIssue({ code: 'custom', path: ['endpoints'], message })
  }
  const firstIndex = new Map<string, number>()
  list.forEach(({ id }, index) => {
    if (typeof id !== 'string' || id === '') {
      return
    }
    const first = firstIndex.get(id)
    if (first === undefined) {
      firstIndex.set(id, index)
    } else {
      const message = `id is already used by endpoints[${first}]`
      ctx.addIssue({ code: 'custom', path: ['endpoints', index], message })
    }
  })
}

/** config.yaml: known keys only, defaults applied, every rule checked. Parses into an AppConfig. */
export const configSchema = z
  .strictObject({
    site: z
      .strictObject({
        url: text.refine((url) => url === '' || isHttpUrl(url), {
          error: (issue) => `must be an absolute http(s) URL, got ${quote(issue.input)}`,
        }),
      })
      .nullish(),
    alerting: z
      .strictObject({
        failureThreshold: threshold(DEFAULT_FAILURE_THRESHOLD),
        recoveryThreshold: threshold(DEFAULT_RECOVERY_THRESHOLD),
        notifiers: notifiersSchema,
      })
      .nullish()
      // A missing alerting section gets the same defaults as an empty one.
      .transform(
        (alerting) =>
          alerting ?? {
            failureThreshold: DEFAULT_FAILURE_THRESHOLD,
            recoveryThreshold: DEFAULT_RECOVERY_THRESHOLD,
            notifiers: [],
          },
      ),
    endpoints: z.array(endpointSchema).nullish(),
  })
  .check(z.superRefine((raw, ctx) => checkEndpointList(raw.endpoints, ctx), { when: isObject }))
  .transform(
    (raw) =>
      new AppConfig(
        { url: (raw.site?.url ?? '').replace(/\/+$/, '') },
        raw.alerting,
        (raw.endpoints ?? []).map(({ timeout, ...endpoint }) => ({
          ...endpoint,
          timeoutMs: timeout,
        })),
      ),
  )

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''
  } catch {
    return false
  }
}

function isNotifierName(name: string): name is NotifierName {
  return (NOTIFIER_NAMES as readonly string[]).includes(name)
}

/** A whole decimal number like Go's strconv.Atoi, or null. */
function toInt(value: string): number | null {
  const trimmed = value.trim()
  return /^[+-]?\d+$/.test(trimmed) ? Number(trimmed) : null
}
