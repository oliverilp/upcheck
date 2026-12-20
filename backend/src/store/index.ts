// Storage: what the checker and the API need, as types made of functions, and two
// implementations: DynamoDB (one table, the same layout as the Go version) and in-memory
// (for tests). store-suite.ts is the behaviour suite both must pass.

export { createDynamoStore, type DynamoStoreDeps } from './dynamo/dynamo-store.ts'
export { createTable, deleteTable, READ_CAPACITY, WRITE_CAPACITY } from './dynamo/table.ts'
export { createMemoryStore } from './memory/memory-store.ts'
export {
  CHECK_TTL,
  HOURLY_TTL,
  IncidentMismatchError,
  type Bulk,
  type CheckerStore,
  type DatedRollup,
  type IncidentQuery,
  type Store,
  type StoreReader,
  type TimedRollup,
} from './types.ts'
