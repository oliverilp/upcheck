import type { Clock, Logger } from '../shared/index.ts'
import type { StoreReader } from '../store/index.ts'

/** Everything the API needs. */
export type ApiDeps = {
  /** The configured endpoints, in config order. Only the ids: the API never sees a URL. */
  endpointIds: readonly string[]
  store: StoreReader
  clock: Clock
  logger: Logger
}
