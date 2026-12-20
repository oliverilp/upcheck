// Shared fakes and helpers for tests. Only test files may import this folder.

export { localDynamoClient } from './dynamodb.ts'
export { createRecordingLogger, type LogLine } from './logger.ts'
