/** Limits and defaults. MAX_ENDPOINTS keeps one checker run inside the table's provisioned write capacity. */
export const LIMITS = {
  maxEndpoints: 50,
  defaultTimeoutMs: 10_000,
  minTimeoutMs: 1000,
  maxTimeoutMs: 15_000,
  defaultFailureThreshold: 2,
  defaultRecoveryThreshold: 1,
  maxThreshold: 10,
  maxSiteTitle: 60,
  maxSiteDescription: 300,
} as const

/** The title of a status page whose config sets none. */
export const DEFAULT_SITE_TITLE = 'upcheck'

export const NOTIFIER_NAMES = ['telegram', 'discord'] as const
export type NotifierName = (typeof NOTIFIER_NAMES)[number]

/** Endpoint ids: slugs that key the stored history. */
export const ENDPOINT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/

/** An inclusive range of HTTP status codes. */
export type StatusRange = { min: number; max: number }

/** One monitored HTTP endpoint. */
export type Endpoint = {
  id: string
  name: string
  group: string
  url: string
  method: 'GET' | 'HEAD'
  /** The acceptable status codes. */
  expectedStatus: StatusRange[]
  timeoutMs: number
  /** Text that must appear in the first 1 MiB of the body; '' for none. */
  keyword: string
}

/** The validated config.yaml. */
export type Config = {
  site: {
    /** The status page's URL without a trailing slash, or ''. */
    url: string
    /** Branding, published in status.json: the page's title (header, footer, browser tab). */
    title: string
    /** The page's meta description, or ''. */
    description: string
    /** An http(s) URL or a path like /logo.svg that replaces the default mark, or ''. */
    logoUrl: string
  }
  alerting: {
    failureThreshold: number
    recoveryThreshold: number
    notifiers: NotifierName[]
  }
  endpoints: Endpoint[]
}

/** Whether `code` is in one of the ranges. */
export function statusMatches(expected: readonly StatusRange[], code: number): boolean {
  return expected.some((range) => code >= range.min && code <= range.max)
}

/** The ranges the way config.yaml writes them, for example "200, 300-399". */
export function formatStatusRanges(expected: readonly StatusRange[]): string {
  return expected.map(({ min, max }) => (min === max ? `${min}` : `${min}-${max}`)).join(', ')
}

/** The endpoint with the given id. */
export function findEndpoint(config: Config, id: string): Endpoint | undefined {
  return config.endpoints.find((endpoint) => endpoint.id === id)
}
