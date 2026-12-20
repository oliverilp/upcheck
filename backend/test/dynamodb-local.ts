import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { type TestContext, inject } from 'vitest'

import { createTable, deleteTable } from '../src/store/dynamo/dynamo-table.ts'

let client: DynamoDBClient | undefined
let tableCount = 0
const runId = Date.now().toString(36)

/** A client for the DynamoDB Local container that test/dynamodb-local.global-setup.ts started. */
export function dynamoDbLocal(): DynamoDBClient {
  client ??= new DynamoDBClient({
    endpoint: inject('dynamoDbEndpoint'),
    region: 'eu-north-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  })
  return client
}

/** Creates a fresh table for one test, deleted when it finishes, so tests can run in parallel. */
export async function newTable(context: TestContext): Promise<string> {
  const name = `upcheck-test-${runId}-${++tableCount}`
  await createTable(dynamoDbLocal(), name)
  context.onTestFinished(() => deleteTable(dynamoDbLocal(), name))
  return name
}
