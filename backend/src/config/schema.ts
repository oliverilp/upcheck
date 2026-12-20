import { z } from 'zod'

import { formatDuration, parseDuration } from '../shared/index.ts'

import {
  ENDPOINT_ID_PATTERN,
  LIMITS,
  NOTIFIER_NAMES,
  type Config,
  type NotifierName,
  type StatusRange,
} from './types.ts'

// config.yaml as a zod schema. Each field parses its raw YAML value into the Config value or
// reports a problem in the Go version's words; problems don't stop the other fields, so
// one run reports every problem at once. Unknown keys and wrong types (the YAML decoding
// errors of the Go version) fail too.

/** The result of parsing one value: the value, or a problem in the Go version's words. */
type Parsed<T> = { value: T } | { problem: string }

const ok = <T>(value: T): Parsed<T> => ({ value })
const problem = (message: string): Parsed<never> => ({ problem: message })

/** A zod transform from a parse function: reports the problem and lets the other fields go on. */
function parsedBy<In, Out>(parse: (input: In) => Parsed<Out>) {
  return (input: In, ctx: z.RefinementCtx): Out => {
    const result = parse(input)
    if ('value' in result) return result.value
    ctx.addIssue({ code: 'custom', message: result.problem, input, continue: true })
    return z.NEVER
  }
}

/** A YAML scalar read as text: `200` and `"200"` are the same, and a missing value is ''. */
const text = z.preprocess(
  (value) =>
    typeof value === 'number' || typeof value === 'boolean' ? String(value) : (value ?? ''),
  z.string(),
)

/** A list that may be missing or null (empty). */
const list = <T extends z.ZodType>(item: T) => z.preprocess((value) => value ?? [], z.array(item))

/** A mapping that may be missing or null (all defaults). */
const section = <T extends z.ZodRawShape>(shape: T) =>
  z.preprocess((value) => value ?? {}, z.strictObject(shape))

const threshold = (fallback: number) =>
  z
    .preprocess((value) => value ?? undefined, z.int().optional())
    .transform(
      parsedBy((value: number | undefined): Parsed<number> =>
        value === undefined
          ? ok(fallback)
          : value >= 1 && value <= LIMITS.maxThreshold
            ? { value }
            : problem(`must be between 1 and ${LIMITS.maxThreshold}, got ${value}`),
      ),
    )

const required = text.transform(
  parsedBy((s: string) => (s.trim() === '' ? problem('is required') : ok(s.trim()))),
)

const endpointSchema = z
  .strictObject({
    id: text.transform(
      parsedBy((id: string) =>
        ENDPOINT_ID_PATTERN.test(id) ? ok(id) : problem(`must match ${ENDPOINT_ID_PATTERN.source}`),
      ),
    ),
    name: required,
    group: required,
    url: text.transform(parsedBy(parseHttpUrl)),
    method: text.transform(parsedBy(parseMethod)),
    timeout: text.transform(parsedBy(parseTimeout)),
    expectedStatus: list(text.transform(parsedBy(parseStatusRange))).transform((ranges) =>
      ranges.length > 0 ? ranges : [{ min: 200, max: 399 }],
    ),
    keyword: text,
  })
  .superRefine((endpoint, ctx) => {
    if (endpoint.keyword !== '' && endpoint.method === 'HEAD') {
      ctx.addIssue({
        code: 'custom',
        message: 'needs method GET (a HEAD response has no body)',
        path: ['keyword'],
      })
    }
  })
  .transform(({ timeout, ...endpoint }) => ({ ...endpoint, timeoutMs: timeout }))

const notifiersSchema = list(
  text.transform(
    parsedBy((name: string): Parsed<NotifierName> => {
      const known = NOTIFIER_NAMES.find((n) => n === name)
      return known === undefined
        ? problem(`unknown notifier ${quote(name)} (want ${NOTIFIER_NAMES.join(' or ')})`)
        : ok(known)
    }),
  ),
).superRefine((names, ctx) => {
  names.forEach((name, i) => {
    if (names.indexOf(name) < i)
      ctx.addIssue({ code: 'custom', message: `${quote(name)} is listed twice`, path: [i] })
  })
})

const endpointsSchema = list(endpointSchema).superRefine((endpoints, ctx) => {
  if (endpoints.length === 0) ctx.addIssue('at least one endpoint is required')
  if (endpoints.length > LIMITS.maxEndpoints) {
    ctx.addIssue(`at most ${LIMITS.maxEndpoints} endpoints are supported, got ${endpoints.length}`)
  }
  endpoints.forEach(({ id }, i) => {
    const first = endpoints.findIndex((other) => other.id === id)
    if (first < i && typeof id === 'string' && id !== '') {
      ctx.addIssue({
        code: 'custom',
        message: `id is already used by endpoints[${first}]`,
        path: [i],
      })
    }
  })
})

/** The document of config.yaml, parsed into a validated Config. */
export const configSchema: z.ZodType<Config> = z.strictObject({
  site: section({
    url: text
      .transform(parsedBy((url: string) => (url === '' ? ok('') : parseHttpUrl(url))))
      .transform((url) => url.replace(/\/+$/, '')),
  }),
  alerting: section({
    failureThreshold: threshold(LIMITS.defaultFailureThreshold),
    recoveryThreshold: threshold(LIMITS.defaultRecoveryThreshold),
    notifiers: notifiersSchema,
  }),
  endpoints: endpointsSchema,
})

function parseHttpUrl(s: string): Parsed<string> {
  // Absolute, http(s) and with a host, as the Go version checked it with url.Parse.
  const url = /^https?:\/\/[^/?#]/i.test(s) ? URL.parse(s) : null
  return url !== null && url.host !== ''
    ? ok(s)
    : problem(`must be an absolute http(s) URL, got ${quote(s)}`)
}

function parseMethod(raw: string): Parsed<'GET' | 'HEAD'> {
  const method = raw.trim().toUpperCase()
  if (method === '' || method === 'GET') return ok('GET')
  if (method === 'HEAD') return ok('HEAD')
  return problem(`must be GET or HEAD, got ${quote(raw)}`)
}

function parseTimeout(raw: string): Parsed<number> {
  if (raw === '') return ok(LIMITS.defaultTimeoutMs)
  const ms = parseDuration(raw)
  if (ms === undefined) return problem(`${quote(raw)} is not a duration like 10s`)
  if (ms < LIMITS.minTimeoutMs || ms > LIMITS.maxTimeoutMs) {
    const [min, max] = [formatDuration(LIMITS.minTimeoutMs), formatDuration(LIMITS.maxTimeoutMs)]
    return problem(`must be between ${min} and ${max}, got ${formatDuration(ms)}`)
  }
  return ok(ms)
}

function parseStatusRange(raw: string): Parsed<StatusRange> {
  const s = raw.trim()
  const dash = s.indexOf('-')
  const [lo, hi] = dash < 0 ? [s, s] : [s.slice(0, dash), s.slice(dash + 1)]
  const min = parseGoInt(lo.trim())
  const max = parseGoInt(hi.trim())
  if (min === undefined || max === undefined)
    return problem(`${quote(s)} is not a status code or a range like 200-299`)
  if (min < 100 || max > 599) return problem(`${quote(s)} is outside 100-599`)
  if (min > max) return problem(`${quote(s)} has its bounds the wrong way round`)
  return ok({ min, max })
}

/** Like Go's strconv.Atoi: an optional sign and decimal digits, nothing else. */
function parseGoInt(s: string): number | undefined {
  return /^[+-]?\d+$/.test(s) ? Number(s) : undefined
}

/** Quotes like Go's %q, close enough for config values. */
function quote(s: string): string {
  return JSON.stringify(s)
}
