import { TransactionCanceledException, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type QueryCommandInput,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb'

import { opensIncident, rollupOf } from '../../domain/index.ts'
import {
  mapWithConcurrency,
  sleep,
  startOfHour,
  toRfc3339,
  utcDate,
  wrapError,
  type EpochSeconds,
} from '../../shared/index.ts'
import { HOURLY_TTL, IncidentMismatchError, type Store } from '../types.ts'

import {
  alertFromItem,
  alertItem,
  checkFromItem,
  checkItem,
  incidentFromItem,
  incidentItems,
  rollupFromItem,
  stateFromItem,
  stateItem,
  type AlertItem,
  type CheckItem,
  type IncidentItem,
  type RollupItem,
  type StateItem,
} from './items.ts'
import {
  ALERT_PK,
  DAY_PREFIX,
  ENDPOINT_INCIDENT_PREFIX,
  HOUR_PREFIX,
  INCIDENT_PK,
  STATE_PK,
  alertSK,
  checkSK,
  daySK,
  endpointIncidentSK,
  endpointPK,
  hourSK,
  incidentSK,
  unixFromSK,
} from './keys.ts'

export type DynamoStoreDeps = {
  client: DynamoDBClient
  table: string
}

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

// "total" is a DynamoDB reserved word, so every counter goes through a name placeholder.
const ADD_COUNTERS = '#total :total, #up :up, #lat :lat'
const COUNTER_NAMES = { '#total': 'total', '#up': 'upCount', '#lat': 'latencySumMs' }

/**
 * The DynamoDB Store on one table (see createTable): every read is a Query (eventually
 * consistent), rollups are atomic ADD counters and a state transition is a transaction.
 * Point the client at DynamoDB Local with AWS_ENDPOINT_URL_DYNAMODB; there is no special
 * code path.
 */
export function createDynamoStore(deps: DynamoStoreDeps): Store {
  const { table } = deps
  // Items as plain objects; the document client converts them to and from DynamoDB's format.
  const client = DynamoDBDocumentClient.from(deps.client, {
    marshallOptions: { removeUndefinedValues: true },
  })

  async function queryAll<Item>(
    input: Omit<QueryCommandInput, 'TableName'>,
    signal?: AbortSignal,
  ): Promise<Item[]> {
    // A Query page holds at most 1 MB: follow the pages.
    const items: Item[] = []
    let startKey: Record<string, unknown> | undefined
    do {
      const page = await client.send(
        new QueryCommand({ ...input, TableName: table, ExclusiveStartKey: startKey }),
        { abortSignal: signal },
      )
      items.push(...((page.Items ?? []) as Item[]))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return items
  }

  function queryBetween<Item>(pk: string, fromSK: string, toSK: string, signal?: AbortSignal) {
    return queryAll<Item>(
      {
        KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
        ExpressionAttributeValues: { ':pk': pk, ':from': fromSK, ':to': toSK },
      },
      signal,
    )
  }

  /** Sets endedAt on both copies of an open incident; fails the transaction if it isn't open. */
  function closeIncident(
    endpointId: string,
    start: EpochSeconds,
    end: EpochSeconds,
  ): TransactItem[] {
    return [
      [INCIDENT_PK, incidentSK(start, endpointId)],
      [endpointPK(endpointId), endpointIncidentSK(start)],
    ].map(([PK, SK]) => ({
      Update: {
        TableName: table,
        Key: { PK, SK },
        UpdateExpression: 'SET endedAt = :end',
        ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(endedAt)',
        ExpressionAttributeValues: { ':end': end },
      },
    }))
  }

  /** Runs a transaction; resolves false when a condition failed (nothing was written). */
  async function transact(items: TransactItem[], signal?: AbortSignal): Promise<boolean> {
    try {
      await client.send(new TransactWriteCommand({ TransactItems: items }), { abortSignal: signal })
      return true
    } catch (error) {
      if (isConditionFailure(error)) return false
      throw error
    }
  }

  async function batchPut(items: readonly object[], signal?: AbortSignal): Promise<void> {
    let pending = items.map((Item) => ({ PutRequest: { Item: Item as Record<string, unknown> } }))
    for (let attempt = 0; pending.length > 0; attempt++) {
      if (attempt > 0) {
        if (attempt > 8) throw new Error(`batch write: ${pending.length} items still unprocessed`)
        await sleep(attempt * 100, signal)
      }
      const out = await client
        .send(new BatchWriteCommand({ RequestItems: { [table]: pending } }), {
          abortSignal: signal,
        })
        .catch((error: unknown) => {
          throw wrapError('batch write', error)
        })
      pending = (out.UnprocessedItems?.[table] ?? []).flatMap((request) =>
        request.PutRequest?.Item ? [{ PutRequest: { Item: request.PutRequest.Item } }] : [],
      )
    }
  }

  const store: Store = {
    async states(signal) {
      const items = await queryAll<StateItem>(
        { KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': STATE_PK } },
        signal,
      ).catch(rethrow('query states'))
      return new Map(items.map((item) => [item.SK, stateFromItem(item)]))
    },

    // The keys of the STATE partition only: a fraction of a read unit.
    async endpointIds(signal) {
      const items = await queryAll<Pick<StateItem, 'SK'>>(
        {
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': STATE_PK },
          ProjectionExpression: 'SK',
        },
        signal,
      ).catch(rethrow('query endpoint ids'))
      return items.map((item) => item.SK).sort()
    },

    // PutItem C#, then ADD to H# (returning the new totals) and D#: three writes, 3 WCU.
    async recordCheck(result, signal) {
      const options = { abortSignal: signal }
      await client
        .send(new PutCommand({ TableName: table, Item: checkItem(result) }), options)
        .catch(rethrow(`put check ${result.endpointId}`))

      const add = rollupOf(result)
      const values = { ':total': add.total, ':up': add.up, ':lat': add.latencySumMs }
      const pk = endpointPK(result.endpointId)
      const hourStart = startOfHour(result.at)
      const hour = await client
        .send(
          new UpdateCommand({
            TableName: table,
            Key: { PK: pk, SK: hourSK(hourStart) },
            UpdateExpression: `SET #ttl = if_not_exists(#ttl, :ttl) ADD ${ADD_COUNTERS}`,
            ExpressionAttributeNames: { '#ttl': 'ttl', ...COUNTER_NAMES },
            ExpressionAttributeValues: { ':ttl': hourStart + HOURLY_TTL, ...values },
            ReturnValues: 'UPDATED_NEW',
          }),
          options,
        )
        .catch(rethrow(`add to hourly rollup ${result.endpointId}`))

      await client
        .send(
          new UpdateCommand({
            TableName: table,
            Key: { PK: pk, SK: daySK(utcDate(result.at)) },
            UpdateExpression: `ADD ${ADD_COUNTERS}`,
            ExpressionAttributeNames: COUNTER_NAMES,
            ExpressionAttributeValues: values,
          }),
          options,
        )
        .catch(rethrow(`add to daily rollup ${result.endpointId}`))
      return rollupFromItem(hour.Attributes as RollupItem)
    },

    async saveState(state, signal) {
      await client
        .send(new PutCommand({ TableName: table, Item: stateItem(state) }), { abortSignal: signal })
        .catch(rethrow(`put state ${state.endpointId}`))
    },

    // One TransactWriteItems with the state, both incident copies and the alert (4 items,
    // 8 WCU). If an incident copy isn't where it should be, the state is saved on its own.
    async saveTransition(state, transition, signal) {
      const opens = opensIncident(transition)
      const items: TransactItem[] = [
        { Put: { TableName: table, Item: stateItem(state) } },
        { Put: { TableName: table, Item: alertItem(transition) } },
      ]
      if (opens) {
        const incident = {
          endpointId: transition.endpointId,
          startedAt: transition.incidentStart,
          reason: transition.reason,
        }
        for (const Item of incidentItems(incident)) {
          items.push({
            Put: { TableName: table, Item, ConditionExpression: 'attribute_not_exists(PK)' },
          })
        }
      } else {
        items.push(...closeIncident(transition.endpointId, transition.incidentStart, transition.at))
      }

      const saved = await transact(items, signal).catch(
        rethrow(`save transition ${transition.endpointId} ${transition.from}→${transition.to}`),
      )
      if (saved) return
      await store.saveState(state, signal)
      const when = `${transition.endpointId} at ${toRfc3339(transition.incidentStart)}`
      throw new IncidentMismatchError(
        opens ? `incident ${when} already exists` : `no open incident ${when} to close`,
      )
    },

    async pendingAlerts(signal) {
      const items = await queryAll<AlertItem>(
        { KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': ALERT_PK } },
        signal,
      ).catch(rethrow('query pending alerts'))
      return items.map(alertFromItem)
    },

    async clearAlert(transition, signal) {
      await client
        .send(
          new DeleteCommand({
            TableName: table,
            Key: { PK: ALERT_PK, SK: alertSK(transition.at, transition.endpointId) },
          }),
          { abortSignal: signal },
        )
        .catch(rethrow(`clear alert ${transition.endpointId}`))
    },

    // Delete STATE/<id> and, if the endpoint was down, close its incident. A missing incident
    // doesn't stop the delete.
    async retire(state, at, signal) {
      const deleteState = {
        Delete: { TableName: table, Key: { PK: STATE_PK, SK: state.endpointId } },
      }
      if (state.status === 'down') {
        const done = await transact(
          [deleteState, ...closeIncident(state.endpointId, state.since, at)],
          signal,
        ).catch(rethrow(`retire ${state.endpointId}`))
        if (done) return
      }
      await client
        .send(new DeleteCommand(deleteState.Delete), { abortSignal: signal })
        .catch(rethrow(`retire ${state.endpointId}`))
    },

    async checks(endpointId, from, to, signal) {
      const items = await queryBetween<CheckItem>(
        endpointPK(endpointId),
        checkSK(from),
        checkSK(to),
        signal,
      ).catch(rethrow(`query checks ${endpointId}`))
      return items.map((item) => checkFromItem(item, endpointId))
    },

    async hourlyRollups(endpointId, from, to, signal) {
      const items = await queryBetween<RollupItem>(
        endpointPK(endpointId),
        hourSK(from),
        hourSK(to),
        signal,
      ).catch(rethrow(`query hourly rollups ${endpointId}`))
      return items.map((item) => ({
        start: unixFromSK(item.SK, HOUR_PREFIX),
        ...rollupFromItem(item),
      }))
    },

    async dailyRollups(endpointId, fromDate, toDate, signal) {
      const items = await queryBetween<RollupItem>(
        endpointPK(endpointId),
        daySK(fromDate),
        daySK(toDate),
        signal,
      ).catch(rethrow(`query daily rollups ${endpointId}`))
      return items.map((item) => ({
        date: item.SK.slice(DAY_PREFIX.length),
        ...rollupFromItem(item),
      }))
    },

    // Query PK = "INC" (every endpoint) or PK = EP#id AND begins_with(SK, "I#"), newest first,
    // one page with Limit.
    async incidents({ endpointId, limit }, signal) {
      const key =
        endpointId === undefined
          ? {
              KeyConditionExpression: 'PK = :pk',
              ExpressionAttributeValues: { ':pk': INCIDENT_PK },
            }
          : {
              KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
              ExpressionAttributeValues: {
                ':pk': endpointPK(endpointId),
                ':prefix': ENDPOINT_INCIDENT_PREFIX,
              },
            }
      const out = await client
        .send(
          new QueryCommand({
            TableName: table,
            ...key,
            ScanIndexForward: false,
            Limit: Math.min(Math.max(limit, 1), 1000),
          }),
          { abortSignal: signal },
        )
        .catch(rethrow('query incidents'))
      return ((out.Items ?? []) as IncidentItem[]).map(incidentFromItem)
    },

    // BatchWriteItem: 25 puts per request, 4 requests at a time.
    async load(bulk, signal) {
      const items: object[] = [
        ...bulk.checks.map(checkItem),
        ...[...bulk.hourly].flatMap(([endpointId, rollups]) =>
          rollups.map((r): RollupItem => ({
            PK: endpointPK(endpointId),
            SK: hourSK(r.start),
            total: r.total,
            upCount: r.up,
            latencySumMs: r.latencySumMs,
            ttl: r.start + HOURLY_TTL,
          })),
        ),
        ...[...bulk.daily].flatMap(([endpointId, rollups]) =>
          rollups.map((r): RollupItem => ({
            PK: endpointPK(endpointId),
            SK: daySK(r.date),
            total: r.total,
            upCount: r.up,
            latencySumMs: r.latencySumMs,
          })),
        ),
        ...bulk.states.map(stateItem),
        ...bulk.incidents.flatMap(incidentItems),
      ]
      const chunks = Array.from({ length: Math.ceil(items.length / 25) }, (_, i) =>
        items.slice(i * 25, i * 25 + 25),
      )
      await mapWithConcurrency(chunks, 4, (chunk) => batchPut(chunk, signal))
    },
  }
  return store
}

function isConditionFailure(error: unknown): boolean {
  return (
    error instanceof TransactionCanceledException &&
    (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed')
  )
}

/** A .catch handler that rethrows with context: "put check a: <cause>". */
function rethrow(context: string) {
  return (error: unknown): never => {
    throw wrapError(context, error)
  }
}
