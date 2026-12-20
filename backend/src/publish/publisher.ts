/** Replaces status.json. An abstract class so it can be the injection token. */
export abstract class Publisher {
  abstract publish(statusJson: string, signal?: AbortSignal): Promise<void>
}

/** Headers of status.json. Browsers and CloudFront may reuse it for 30 s; the checker rewrites it every minute. */
export const STATUS_CONTENT_TYPE = 'application/json'
export const STATUS_CACHE_CONTROL = 'public, max-age=30'
