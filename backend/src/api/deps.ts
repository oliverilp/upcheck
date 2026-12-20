import type { Clock, Logger } from '../shared/index.ts'
import type { StoreReader } from '../store/index.ts'

import type { EndpointIds } from './endpoint-ids.ts'

/** Everything the API needs. */
export type ApiDeps = {
  /** The known endpoints (cachedEndpointIds in production). Only ids: the API never sees a URL. */
  endpointIds: EndpointIds
  store: StoreReader
  clock: Clock
  logger: Logger
}
