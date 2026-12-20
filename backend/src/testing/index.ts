// Shared fakes and helpers for tests, built from the feature types. Only test files may
// import this folder.

export { localDynamoClient } from './dynamodb.ts'
export {
  createRecordingNotifier,
  createRecordingPublisher,
  createScriptedProber,
  testConfig,
  testEndpoint,
} from './fakes.ts'
export { createRecordingLogger, type LogLine } from './logger.ts'
