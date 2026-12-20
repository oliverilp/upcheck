import type { Config } from '../config/index.ts'
import type { Clock, Logger } from '../shared/index.ts'
import type { StoreReader } from '../store/index.ts'

/** Everything the API needs. */
export type ApiDeps = {
  config: Config
  store: StoreReader
  clock: Clock
  logger: Logger
}
