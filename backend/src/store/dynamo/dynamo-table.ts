import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  type DynamoDBClient,
  ResourceNotFoundException,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
  waitUntilTableNotExists,
} from '@aws-sdk/client-dynamodb'

import { wrapError } from '../../common/errors.ts'

/** Provisioned capacity of the table (the free tier covers 25 of each). */
export const READ_CAPACITY = 5
export const WRITE_CAPACITY = 5

const WAIT_SECONDS = 60

/**
 * Creates the table if it doesn't exist, waits until it is active and turns on TTL on the "ttl"
 * attribute. Safe to run again. Terraform owns the real table; this is for DynamoDB Local and the
 * integration tests.
 */
export async function createTable(client: DynamoDBClient, table: string): Promise<void> {
  try {
    await client.send(new DescribeTableCommand({ TableName: table }))
  } catch (error) {
    if (!(error instanceof ResourceNotFoundException)) {
      throw wrapError(`describe table ${table}`, error)
    }
    try {
      await client.send(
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
      )
    } catch (createError) {
      throw wrapError(`create table ${table}`, createError)
    }
  }

  try {
    await waitUntilTableExists({ client, maxWaitTime: WAIT_SECONDS }, { TableName: table })
  } catch (error) {
    throw wrapError(`wait for table ${table}`, error)
  }

  try {
    const ttl = await client.send(new DescribeTimeToLiveCommand({ TableName: table }))
    if (ttl.TimeToLiveDescription?.TimeToLiveStatus === 'ENABLED') {
      return
    }
  } catch (error) {
    throw wrapError(`describe TTL of ${table}`, error)
  }
  try {
    await client.send(
      new UpdateTimeToLiveCommand({
        TableName: table,
        TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      }),
    )
  } catch (error) {
    throw wrapError(`enable TTL on ${table}`, error)
  }
}

/** Deletes the table if it exists and waits until it is gone. */
export async function deleteTable(client: DynamoDBClient, table: string): Promise<void> {
  try {
    await client.send(new DeleteTableCommand({ TableName: table }))
  } catch (error) {
    if (error instanceof ResourceNotFoundException) {
      return
    }
    throw wrapError(`delete table ${table}`, error)
  }
  try {
    await waitUntilTableNotExists({ client, maxWaitTime: WAIT_SECONDS }, { TableName: table })
  } catch (error) {
    throw wrapError(`wait for table ${table} to go`, error)
  }
}
