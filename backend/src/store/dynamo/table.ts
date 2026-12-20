import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  ResourceNotFoundException,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
  waitUntilTableNotExists,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'

import { wrapError } from '../../shared/index.ts'

/** Provisioned capacity of the table (the free tier covers 25 of each). */
export const READ_CAPACITY = 5
export const WRITE_CAPACITY = 5

const WAIT_SECONDS = 60

/**
 * Creates the table if it doesn't exist, waits until it is active and turns on TTL on the
 * "ttl" attribute. It is safe to run again. Terraform owns the real table; this is for
 * DynamoDB Local and the integration tests.
 */
export async function createTable(
  client: DynamoDBClient,
  table: string,
  signal?: AbortSignal,
): Promise<void> {
  const options = { abortSignal: signal }
  try {
    await client.send(new DescribeTableCommand({ TableName: table }), options)
  } catch (error) {
    if (!(error instanceof ResourceNotFoundException))
      throw wrapError(`describe table ${table}`, error)
    await client
      .send(
        new CreateTableCommand({
          TableName: table,
          AttributeDefinitions: [
            { AttributeName: 'PK', AttributeType: 'S' },
            { AttributeName: 'SK', AttributeType: 'S' },
          ],
          KeySchema: [
            { AttributeName: 'PK', KeyType: 'HASH' },
            { AttributeName: 'SK', KeyType: 'RANGE' },
          ],
          BillingMode: 'PROVISIONED',
          ProvisionedThroughput: {
            ReadCapacityUnits: READ_CAPACITY,
            WriteCapacityUnits: WRITE_CAPACITY,
          },
        }),
        options,
      )
      .catch((cause: unknown) => {
        throw wrapError(`create table ${table}`, cause)
      })
  }

  await waitUntilTableExists(
    { client, maxWaitTime: WAIT_SECONDS, abortSignal: signal },
    { TableName: table },
  ).catch((cause: unknown) => {
    throw wrapError(`wait for table ${table}`, cause)
  })

  const ttl = await client
    .send(new DescribeTimeToLiveCommand({ TableName: table }), options)
    .catch((cause: unknown) => {
      throw wrapError(`describe TTL of ${table}`, cause)
    })
  if (ttl.TimeToLiveDescription?.TimeToLiveStatus === 'ENABLED') return
  await client
    .send(
      new UpdateTimeToLiveCommand({
        TableName: table,
        TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      }),
      options,
    )
    .catch((cause: unknown) => {
      throw wrapError(`enable TTL on ${table}`, cause)
    })
}

/** Deletes the table if it exists and waits until it is gone. */
export async function deleteTable(
  client: DynamoDBClient,
  table: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await client.send(new DeleteTableCommand({ TableName: table }), { abortSignal: signal })
  } catch (error) {
    if (error instanceof ResourceNotFoundException) return
    throw wrapError(`delete table ${table}`, error)
  }
  await waitUntilTableNotExists(
    { client, maxWaitTime: WAIT_SECONDS, abortSignal: signal },
    { TableName: table },
  ).catch((cause: unknown) => {
    throw wrapError(`wait for table ${table} to go`, cause)
  })
}
