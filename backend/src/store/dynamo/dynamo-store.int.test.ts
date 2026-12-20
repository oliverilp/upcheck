import { randomUUID } from 'node:crypto'

import { DescribeTimeToLiveCommand, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { afterAll, describe, expect, inject, it } from 'vitest'

import { newState } from '../../domain/index.ts'
import { MINUTE, startOfHour } from '../../shared/index.ts'
import { localDynamoClient } from '../../testing/index.ts'
import { BASE, storeSuite } from '../store-suite.ts'
import { CHECK_TTL, HOURLY_TTL } from '../types.ts'

import { createDynamoStore } from './dynamo-store.ts'
import { createTable, deleteTable } from './table.ts'

const client = localDynamoClient(inject('dynamodbEndpoint'))
const tables: string[] = []

/** A fresh table, so tests can run in parallel without sharing data. */
async function newTable(): Promise<string> {
  const name = `upcheck-test-${randomUUID()}`
  tables.push(name)
  await createTable(client, name)
  return name
}

afterAll(async () => {
  await Promise.all(tables.map((name) => deleteTable(client, name)))
})

storeSuite(async () => createDynamoStore({ client, table: await newTable() }))

async function attributes(table: string, PK: string, SK: string) {
  const out = await client.send(
    new GetItemCommand({ TableName: table, Key: { PK: { S: PK }, SK: { S: SK } } }),
  )
  return out.Item
}

const unix10 = (seconds: number) => String(seconds).padStart(10, '0')

describe('the DynamoDB table', () => {
  it('is created idempotently, with TTL on', async () => {
    const table = await newTable()
    await createTable(client, table)
    const out = await client.send(new DescribeTimeToLiveCommand({ TableName: table }))
    expect(out.TimeToLiveDescription).toMatchObject({
      TimeToLiveStatus: 'ENABLED',
      AttributeName: 'ttl',
    })
  })

  it('has ttl only on raw checks and hourly rollups', async () => {
    const table = await newTable()
    const store = createDynamoStore({ client, table })
    const at = BASE + 17 * MINUTE
    await store.recordCheck({
      endpointId: 'a',
      at,
      ok: true,
      latencyMs: 1,
      statusCode: 200,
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

    const hour = startOfHour(at)
    for (const [PK, SK, ttl] of [
      ['EP#a', `C#${unix10(at)}`, at + CHECK_TTL],
      ['EP#a', `H#${unix10(hour)}`, hour + HOURLY_TTL],
      ['EP#a', 'D#2026-12-20', undefined],
      ['STATE', 'a', undefined],
      ['INC', `${unix10(at)}#a`, undefined],
      ['EP#a', `I#${unix10(at)}`, undefined],
    ] as const) {
      const item = await attributes(table, PK, SK)
      expect(item, `${PK}/${SK}`).toBeDefined()
      expect(item?.ttl?.N, `${PK}/${SK}`).toBe(ttl === undefined ? undefined : String(ttl))
    }
  })

  it('sets the hourly ttl with the first check of the hour only', async () => {
    const table = await newTable()
    const store = createDynamoStore({ client, table })
    for (let i = 0; i < 3; i++) {
      await store.recordCheck({
        endpointId: 'a',
        at: BASE + i * 20 * MINUTE,
        ok: true,
        latencyMs: 0,
        statusCode: 200,
        reason: '',
      })
    }
    const item = await attributes(table, 'EP#a', `H#${unix10(BASE)}`)
    expect(item?.ttl?.N).toBe(String(BASE + HOURLY_TTL))
    expect(item?.total?.N).toBe('3')
  })
})
