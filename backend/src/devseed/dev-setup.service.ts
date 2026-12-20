import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { Injectable, Logger } from '@nestjs/common'

import { Clock } from '../common/clock.ts'
import { AppConfig } from '../config/app-config.ts'
import { Environment } from '../config/environment.ts'
import { DynamoStore } from '../store/dynamo/dynamo-store.ts'
import { createTable, deleteTable } from '../store/dynamo/dynamo-table.ts'
import { DAILY_DAYS, generateHistory } from './generate-history.ts'

export interface DevSetupOptions {
  /** Delete the table first (all local data is lost). */
  readonly reset: boolean
  /** Load a year of fake history for the configured endpoints. */
  readonly seed: boolean
}

/** Prepares DynamoDB Local for development: the table with TTL, and optionally fake history. */
@Injectable()
export class DevSetupService {
  private readonly logger = new Logger(DevSetupService.name)

  constructor(
    private readonly config: AppConfig,
    private readonly env: Environment,
    private readonly client: DynamoDBClient,
    private readonly store: DynamoStore,
    private readonly clock: Clock,
  ) {}

  async run({ reset, seed }: DevSetupOptions): Promise<void> {
    const table = this.env.tableName
    if (reset) {
      await deleteTable(this.client, table)
      this.logger.log(`deleted table ${table}`)
    }
    await createTable(this.client, table)
    this.logger.log(`table ${table} is ready (TTL on "ttl")`)
    if (!seed) {
      return
    }

    const started = performance.now()
    const bulk = generateHistory(this.config, this.clock.now())
    await this.store.load(bulk)
    const ms = Math.round(performance.now() - started)
    this.logger.log(
      `seeded ${bulk.states.length} endpoints: ${bulk.checks.length} raw checks, ${DAILY_DAYS} days, ${bulk.incidents.length} incidents (${ms}ms)`,
    )
  }
}
