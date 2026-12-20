import type { CheckerStore } from './checker-store.ts'
import type { StoreReader } from './store-reader.ts'
import type { Bulk } from './store.types.ts'

/**
 * Everything a store does: both the DynamoDB store and the in-memory store implement it, and the
 * shared behaviour suite (testing/store-behaviour.suite.ts) checks both.
 */
export interface Store extends CheckerStore, StoreReader {
  /** Writes a Bulk, replacing any records with the same keys. */
  load(bulk: Bulk): Promise<void>
}
