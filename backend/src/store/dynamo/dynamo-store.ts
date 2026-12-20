import { TransactionCanceledException } from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand,
  DeleteCommand,
  type DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb'
import { setTimeout as sleep } from 'node:timers/promises'

import { mapWithConcurrency } from '../../common/concurrency.ts'
import { wrapError } from '../../common/errors.ts'
import type { CheckResult, Incident, State, Transition } from '../../domain/monitor.ts'
import { opensIncident } from '../../domain/monitor.ts'
import type { Rollup } from '../../domain/rollup.ts'
import { rollupOf } from '../../domain/rollup.ts'
import { addMs, dayOf, hourStart, unixSeconds } from '../../domain/time.ts'
import { IncidentMismatchError } from '../incident-mismatch.error.ts'
import type { Store } from '../store.ts'
import { type Bulk, type DatedRollup, HOURLY_TTL_MS, type TimedRollup } from '../store.types.ts'
import {
  DAY_PREFIX,
  ENDPOINT_INCIDENT_PREFIX,
  HOUR_PREFIX,
  INCIDENT_PK,
  STATE_PK,
  checkSk,
  daySk,
  endpointIncidentSk,
  endpointPk,
  hourSk,
  incidentSk,
  timeFromSk,
} from './keys.ts'
import {
  type Item,
  fromCheckItem,
  fromIncidentItem,
  fromRollupItem,
  fromStateItem,
  toCheckItem,
  toIncidentItems,
  toStateItem,
} from './items.ts'

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

/** "total" is a DynamoDB reserved word, so every counter goes through a name placeholder. */
const ADD_COUNTERS = 'ADD #total :total, #up :up, #lat :lat'
const COUNTER_NAMES = { '#total': 'total', '#up': 'upCount', '#lat': 'latencySumMs' }

/** BatchWriteItem takes at most 25 items; the seed sends 4 batches at a time. */
const BATCH_SIZE = 25
const BATCH_CONCURRENCY = 4
const BATCH_MAX_RETRIES = 8

/**
 * The store on one DynamoDB table: every read is a Query (eventually consistent), rollups are
 * atomic ADD counters and a status change is one transaction. Point it at DynamoDB Local with
 * AWS_ENDPOINT_URL_DYNAMODB; there is no special code path.
 *
 * Not decorated with @Injectable: StoreModule builds it with a factory, because the table name is
 * a plain string from the environment.
 */
export class DynamoStore implements Store {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  /** Query PK = "STATE". */
  async states(signal?: AbortSignal): Promise<Map<string, State>> {
    const items = await this.queryAll(
      { KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': STATE_PK } },
      'query states',
      signal,
    )
    const states = items.map(fromStateItem)
    return new Map(states.map((state) => [state.endpointId, state]))
  }

  /** PutItem C#, then ADD to H# (returning the new totals) and D#. Three writes, 3 WCU. */
  async recordCheck(result: CheckResult, signal?: AbortSignal): Promise<Rollup> {
    const { endpointId } = result
    await withContext(
      `put check ${endpointId}`,
      this.db.send(new PutCommand({ TableName: this.table, Item: toCheckItem(result) }), {
        abortSignal: signal,
      }),
    )

    const add = rollupOf(result)
    const counters = { ':total': add.total, ':up': add.up, ':lat': add.latencySumMs }
    const hour = hourStart(result.at)
    const updated = await withContext(
      `add to hourly rollup ${endpointId}`,
      this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: endpointPk(endpointId), SK: hourSk(hour) },
          UpdateExpression: `SET #ttl = if_not_exists(#ttl, :ttl) ${ADD_COUNTERS}`,
          ExpressionAttributeNames: { '#ttl': 'ttl', ...COUNTER_NAMES },
          ExpressionAttributeValues: {
            ':ttl': unixSeconds(addMs(hour, HOURLY_TTL_MS)),
            ...counters,
          },
          ReturnValues: 'UPDATED_NEW',
        }),
        { abortSignal: signal },
      ),
    )

    await withContext(
      `add to daily rollup ${endpointId}`,
      this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: endpointPk(endpointId), SK: daySk(dayOf(result.at)) },
          UpdateExpression: ADD_COUNTERS,
          ExpressionAttributeNames: COUNTER_NAMES,
          ExpressionAttributeValues: counters,
        }),
        { abortSignal: signal },
      ),
    )
    return fromRollupItem(updated.Attributes ?? {})
  }

  /** PutItem STATE/<id>. */
  async saveState(state: State, signal?: AbortSignal): Promise<void> {
    await withContext(
      `put state ${state.endpointId}`,
      this.db.send(new PutCommand({ TableName: this.table, Item: toStateItem(state) }), {
        abortSignal: signal,
      }),
    )
  }

  /**
   * One TransactWriteItems with the state and both incident copies (3 items, 6 WCU). If an
   * incident copy isn't where it should be, the state is saved on its own and
   * IncidentMismatchError is thrown.
   */
  async saveTransition(state: State, transition: Transition, signal?: AbortSignal): Promise<void> {
    const { endpointId, incidentStart } = transition
    const incidentWrites = opensIncident(transition)
      ? toIncidentItems({
          endpointId,
          startedAt: incidentStart,
          endedAt: null,
          reason: transition.reason,
        }).map((item): TransactItem => ({
          Put: {
            TableName: this.table,
            Item: item,
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        }))
      : this.closeIncident(endpointId, incidentStart, transition.at)
    try {
      await this.transact(
        [{ Put: { TableName: this.table, Item: toStateItem(state) } }, ...incidentWrites],
        signal,
      )
    } catch (error) {
      if (!isConditionFailure(error)) {
        throw wrapError(`save transition ${endpointId} ${transition.from}→${transition.to}`, error)
      }
      await this.saveState(state, signal)
      throw new IncidentMismatchError(transition)
    }
  }

  /**
   * Deletes STATE/<id> and, if the endpoint was down, closes its incident in the same
   * transaction. A missing incident doesn't stop the delete.
   */
  async retire(state: State, at: Date, signal?: AbortSignal): Promise<void> {
    const key = { PK: STATE_PK, SK: state.endpointId }
    if (state.status === 'down') {
      try {
        await this.transact(
          [
            { Delete: { TableName: this.table, Key: key } },
            ...this.closeIncident(state.endpointId, state.since, at),
          ],
          signal,
        )
        return
      } catch (error) {
        if (!isConditionFailure(error)) {
          throw wrapError(`retire ${state.endpointId}`, error)
        }
      }
    }
    await withContext(
      `retire ${state.endpointId}`,
      this.db.send(new DeleteCommand({ TableName: this.table, Key: key }), { abortSignal: signal }),
    )
  }

  /** Query PK = EP#id AND SK BETWEEN C#from AND C#to. */
  async checks(endpointId: string, from: Date, to: Date): Promise<CheckResult[]> {
    const items = await this.queryBetween(
      endpointPk(endpointId),
      checkSk(from),
      checkSk(to),
      `query checks ${endpointId}`,
    )
    return items.map((item) => fromCheckItem(item, endpointId))
  }

  /** Query PK = EP#id AND SK BETWEEN H#from AND H#to. */
  async hourlyRollups(
    endpointId: string,
    from: Date,
    to: Date,
    signal?: AbortSignal,
  ): Promise<TimedRollup[]> {
    const items = await this.queryBetween(
      endpointPk(endpointId),
      hourSk(from),
      hourSk(to),
      `query hourly rollups ${endpointId}`,
      signal,
    )
    return items.map((item) => ({
      start: timeFromSk(String(item.SK), HOUR_PREFIX),
      rollup: fromRollupItem(item),
    }))
  }

  /** Query PK = EP#id AND SK BETWEEN D#from AND D#to. */
  async dailyRollups(endpointId: string, fromDate: string, toDate: string): Promise<DatedRollup[]> {
    const items = await this.queryBetween(
      endpointPk(endpointId),
      daySk(fromDate),
      daySk(toDate),
      `query daily rollups ${endpointId}`,
    )
    return items.map((item) => ({
      date: String(item.SK).slice(DAY_PREFIX.length),
      rollup: fromRollupItem(item),
    }))
  }

  /**
   * Query PK = "INC" (every endpoint) or PK = EP#id AND begins_with(SK, "I#"), newest first, one
   * page of at most `limit` items.
   */
  async incidents(endpointId: string | undefined, limit: number): Promise<Incident[]> {
    const condition =
      endpointId === undefined
        ? { KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': INCIDENT_PK } }
        : {
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: {
              ':pk': endpointPk(endpointId),
              ':prefix': ENDPOINT_INCIDENT_PREFIX,
            },
          }
    const page = await withContext(
      'query incidents',
      this.db.send(
        new QueryCommand({
          TableName: this.table,
          ...condition,
          ScanIndexForward: false,
          Limit: Math.min(Math.max(limit, 1), 1000),
        }),
      ),
    )
    return (page.Items ?? []).map(fromIncidentItem)
  }

  /** Writes every record with BatchWriteItem: 25 puts per request, 4 requests at a time. */
  async load(bulk: Bulk): Promise<void> {
    const items: Item[] = [
      ...(bulk.checks ?? []).map(toCheckItem),
      ...Object.entries(bulk.hourly ?? {}).flatMap(([endpointId, rollups]) =>
        rollups.map(({ start, rollup }) => ({
          PK: endpointPk(endpointId),
          SK: hourSk(start),
          ...rollupAttributes(rollup),
          ttl: unixSeconds(addMs(start, HOURLY_TTL_MS)),
        })),
      ),
      ...Object.entries(bulk.daily ?? {}).flatMap(([endpointId, rollups]) =>
        rollups.map(({ date, rollup }) => ({
          PK: endpointPk(endpointId),
          SK: daySk(date),
          ...rollupAttributes(rollup),
        })),
      ),
      ...(bulk.states ?? []).map(toStateItem),
      ...(bulk.incidents ?? []).flatMap(toIncidentItems),
    ]
    const batches = Array.from({ length: Math.ceil(items.length / BATCH_SIZE) }, (_, index) =>
      items.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
    )
    await mapWithConcurrency(batches, BATCH_CONCURRENCY, (batch) => this.batchPut(batch))
  }

  /** Puts up to 25 items, retrying the ones DynamoDB leaves unprocessed (throttling). */
  private async batchPut(items: Item[]): Promise<void> {
    let pending = items.map((item) => ({ PutRequest: { Item: item } }))
    for (let attempt = 0; pending.length > 0; attempt++) {
      if (attempt > 0) {
        if (attempt > BATCH_MAX_RETRIES) {
          throw new Error(`batch write: ${pending.length} items still unprocessed`)
        }
        await sleep(attempt * 100)
      }
      const result = await withContext(
        'batch write',
        this.db.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending } })),
      )
      pending = (result.UnprocessedItems?.[this.table] ?? []).flatMap((request) =>
        request.PutRequest?.Item ? [{ PutRequest: { Item: request.PutRequest.Item } }] : [],
      )
    }
  }

  /** The two updates that set endedAt on both copies of an incident, if they exist. */
  private closeIncident(endpointId: string, start: Date, end: Date): TransactItem[] {
    const update = (PK: string, SK: string): TransactItem => ({
      Update: {
        TableName: this.table,
        Key: { PK, SK },
        UpdateExpression: 'SET endedAt = :end',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':end': unixSeconds(end) },
      },
    })
    return [
      update(INCIDENT_PK, incidentSk(start, endpointId)),
      update(endpointPk(endpointId), endpointIncidentSk(start)),
    ]
  }

  private async transact(items: TransactItem[], signal?: AbortSignal): Promise<void> {
    await this.db.send(new TransactWriteCommand({ TransactItems: items }), { abortSignal: signal })
  }

  private queryBetween(
    pk: string,
    fromSk: string,
    toSk: string,
    context: string,
    signal?: AbortSignal,
  ): Promise<Item[]> {
    return this.queryAll(
      {
        KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
        ExpressionAttributeValues: { ':pk': pk, ':from': fromSk, ':to': toSk },
      },
      context,
      signal,
    )
  }

  /** Runs a Query and follows its pages (a page holds at most 1 MB). */
  private async queryAll(
    input: Omit<QueryCommandInput, 'TableName'>,
    context: string,
    signal?: AbortSignal,
  ): Promise<Item[]> {
    const items: Item[] = []
    let startKey: Item | undefined
    do {
      const page = await withContext(
        context,
        this.db.send(
          new QueryCommand({ ...input, TableName: this.table, ExclusiveStartKey: startKey }),
          {
            abortSignal: signal,
          },
        ),
      )
      items.push(...(page.Items ?? []))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return items
  }
}

/** Adds context in front of a failed call's error, like Go's fmt.Errorf("context: %w"). */
async function withContext<T>(context: string, call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (error) {
    throw wrapError(context, error)
  }
}

function rollupAttributes(rollup: Rollup) {
  return { total: rollup.total, upCount: rollup.up, latencySumMs: rollup.latencySumMs }
}

/** Whether a transaction was cancelled because one of its conditions failed. */
function isConditionFailure(error: unknown): boolean {
  return (
    error instanceof TransactionCanceledException &&
    (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed')
  )
}
