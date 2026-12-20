// Prepares DynamoDB Local for development: creates the table with TTL and can load a year
// of fake history. It refuses to touch anything but a local endpoint.
//
//   node dist/local/devsetup.mjs [--reset] [--seed]

import { parseArgs } from 'node:util'

import { createDynamoClient, DEFAULTS, ENV, envOr, requireLocalDynamoDB } from '../aws/index.ts'
import { fileConfigSource } from '../config/index.ts'
import { DAILY_DAYS, generateHistory } from '../dev/index.ts'
import { errorMessage, formatDuration, toEpochSeconds } from '../shared/index.ts'
import { createDynamoStore, createTable, deleteTable } from '../store/index.ts'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      reset: { type: 'boolean', default: false },
      seed: { type: 'boolean', default: false },
    },
  })
  // Never against real AWS: this deletes and overwrites data.
  requireLocalDynamoDB(process.env, false)

  const signal = AbortSignal.timeout(5 * 60_000)
  const client = createDynamoClient()
  const table = envOr(process.env, ENV.table, DEFAULTS.table)
  const print = (line: string) => process.stdout.write(`${line}\n`)

  if (values.reset) {
    await deleteTable(client, table, signal)
    print(`deleted table ${table}`)
  }
  await createTable(client, table, signal)
  print(`table ${table} is ready (TTL on "ttl")`)
  if (!values.seed) return

  const config = await fileConfigSource(envOr(process.env, ENV.configFile, DEFAULTS.configFile))(
    signal,
  )
  const begin = performance.now()
  const bulk = generateHistory(config, toEpochSeconds(new Date()))
  await createDynamoStore({ client, table }).load(bulk, signal)
  const took = formatDuration(Math.round(performance.now() - begin))
  print(
    `seeded ${bulk.states.length} endpoints: ${bulk.checks.length} raw checks, ${DAILY_DAYS} days, ${bulk.incidents.length} incidents (${took})`,
  )
}

try {
  await main()
} catch (error) {
  process.stderr.write(`devsetup: ${errorMessage(error)}\n`)
  process.exit(1)
}
