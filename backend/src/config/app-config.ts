import type { Thresholds } from '../domain/monitor.ts'

// The validated configuration from config.yaml (see config.schema.ts for the rules and
// app/config.example.yaml for the documented format).

export const NOTIFIER_NAMES = ['telegram', 'discord'] as const
export type NotifierName = (typeof NOTIFIER_NAMES)[number]

export type HttpMethod = 'GET' | 'HEAD'

/** An inclusive range of HTTP status codes. */
export interface StatusRange {
  readonly min: number
  readonly max: number
}

/** One monitored HTTP endpoint. */
export interface Endpoint {
  /** A stable slug: it keys the stored history. */
  readonly id: string
  readonly name: string
  readonly group: string
  /** Never shown publicly: not in status.json, the API, alerts or failure reasons. */
  readonly url: string
  readonly method: HttpMethod
  /** The acceptable status codes. Redirects are not followed, so a 3xx is judged like any code. */
  readonly expectedStatus: readonly StatusRange[]
  readonly timeoutMs: number
  /** Text that must appear in the first 1 MiB of the body, or ''. */
  readonly keyword: string
}

export interface Alerting {
  /** Consecutive failed checks before an endpoint counts as down. */
  readonly failureThreshold: number
  /** Consecutive successful checks before it counts as up again. */
  readonly recoveryThreshold: number
  readonly notifiers: readonly NotifierName[]
}

export interface Site {
  /** The public status page without a trailing slash, or '' when not set. Alerts link to it. */
  readonly url: string
}

/**
 * The configuration every part of the app reads. It is a class so that Nest can inject it by
 * type; ConfigModule builds it from the config.yaml embedded at build time.
 */
export class AppConfig {
  constructor(
    readonly site: Site,
    readonly alerting: Alerting,
    readonly endpoints: readonly Endpoint[],
  ) {}

  /** The endpoint with the given id, or undefined when it isn't configured. */
  endpoint(id: string): Endpoint | undefined {
    return this.endpoints.find((endpoint) => endpoint.id === id)
  }

  get thresholds(): Thresholds {
    return { failure: this.alerting.failureThreshold, recovery: this.alerting.recoveryThreshold }
  }
}

/** Whether a status code is in the set. */
export function statusSetContains(set: readonly StatusRange[], code: number): boolean {
  return set.some((range) => code >= range.min && code <= range.max)
}

/** The set the way config.yaml writes it, for example "200, 300-399". */
export function formatStatusSet(set: readonly StatusRange[]): string {
  return set
    .map((range) => (range.min === range.max ? `${range.min}` : `${range.min}-${range.max}`))
    .join(', ')
}
