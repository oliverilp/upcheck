import { DescribeTimeToLiveCommand } from '@aws-sdk/client-dynamodb'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { describe, it } from 'vitest'

import { dynamoDbLocal, newTable } from '../../../test/dynamodb-local.ts'
import { createDocumentClient } from '../../aws/dynamodb.module.ts'
import { newState } from '../../domain/monitor.ts'
import { MINUTE_MS, addMs, hourStart, unixSeconds } from '../../domain/time.ts'
import { CHECK_TTL_MS, HOURLY_TTL_MS } from '../store.types.ts'
import { BASE, describeStoreBehaviour } from '../testing/store-behaviour.suite.ts'
import { DynamoStore } from './dynamo-store.ts'
import { createTable } from './dynamo-table.ts'
import { unix10 } from './keys.ts'

const db = createDocumentClient(dynamoDbLocal())

describeStoreBehaviour(
  'DynamoStore',
  async (context) => new DynamoStore(db, await newTable(context)),
)

describe.concurrent('DynamoDB table', () => {
  it('is created idempotently, with TTL on "ttl"', async (context) => {
    const { expect } = context
    const table = await newTable(context)
    await createTable(dynamoDbLocal(), table)
    const ttl = await dynamoDbLocal().send(new DescribeTimeToLiveCommand({ TableName: table }))
    expect(ttl.TimeToLiveDescription).toMatchObject({
      TimeToLiveStatus: 'ENABLED',
      AttributeName: 'ttl',
    })
  })

  it('gives checks and hourly rollups a TTL, and nothing else', async (context) => {
    const { expect } = context
    const table = await newTable(context)
    const store = new DynamoStore(db, table)
    const at = addMs(BASE, 17 * MINUTE_MS)
    await store.recordCheck({
      endpointId: 'a',
      at,
      ok: true,
      latencyMs: 1,
      statusCode: 0,
      reason: '',
    })
    await store.saveState(newState('a', at))
    await store.saveTransition(newState('a', at), {
      endpointId: 'a',
      from: 'up',
      to: 'down',
      at,
      incidentStart: at,
      reason: 'x',
    })

    const hour = hourStart(at)
    const ttlOf = async (PK: string, SK: string) => {
      const { Item } = await db.send(new GetCommand({ TableName: table, Key: { PK, SK } }))
      expect(Item, `${PK}/${SK}`).toBeDefined()
      return Item?.ttl as unknown
    }
    expect(await ttlOf('EP#a', `C#${unix10(at)}`)).toBe(unixSeconds(addMs(at, CHECK_TTL_MS)))
    expect(await ttlOf('EP#a', `H#${unix10(hour)}`)).toBe(unixSeconds(addMs(hour, HOURLY_TTL_MS)))
    expect(await ttlOf('EP#a', 'D#2026-12-20')).toBeUndefined()
    expect(await ttlOf('STATE', 'a')).toBeUndefined()
    expect(await ttlOf('INC', `${unix10(at)}#a`)).toBeUndefined()
    expect(await ttlOf('EP#a', `I#${unix10(at)}`)).toBeUndefined()
  })

  it('sets the hourly TTL with the first check of the hour and keeps it', async (context) => {
    const { expect } = context
    const table = await newTable(context)
    const store = new DynamoStore(db, table)
    for (const minute of [0, 20, 40]) {
      await store.recordCheck({
        endpointId: 'a',
        at: addMs(BASE, minute * MINUTE_MS),
        ok: true,
        latencyMs: 0,
        statusCode: 0,
        reason: '',
      })
    }
    const { Item } = await db.send(
      new GetCommand({ TableName: table, Key: { PK: 'EP#a', SK: `H#${unix10(BASE)}` } }),
    )
    expect(Item).toMatchObject({ ttl: unixSeconds(addMs(BASE, HOURLY_TTL_MS)), total: 3 })
  })
})
