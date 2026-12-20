// The checker on this machine (`task be:dev:checker`): runs in a loop, writes status.json
// to a file for Vite, logs alerts instead of sending them unless --notify=config, and
// refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a local DynamoDB (override with
// --allow-remote-aws).

import { parseArgs } from 'node:util'

import config from 'virtual:upcheck-config'

import {
  createDynamoClient,
  createLogger,
  DEFAULTS,
  ENV,
  envOr,
  requireLocalDynamoDB,
} from '../aws/index.ts'
import { RUN_TIMEOUT_MS, runChecker, type CheckerDeps } from '../checker/index.ts'
import {
  combineNotifiers,
  createLogNotifier,
  notifiersFromConfig,
  type Notifier,
} from '../notify/index.ts'
import { createHttpProber } from '../probe/index.ts'
import { createFilePublisher } from '../publish/index.ts'
import { createEnvSecrets } from '../secrets/index.ts'
import { errorMessage, formatDuration, parseDuration, sleep } from '../shared/index.ts'
import { createDynamoStore } from '../store/index.ts'

const logger = createLogger('upcheck-checker')

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      once: { type: 'boolean', default: false },
      interval: { type: 'string', default: '1m' },
      notify: { type: 'string', default: 'log' },
      'allow-remote-aws': { type: 'boolean', default: false },
    },
  })
  const intervalMs = parseDuration(values.interval)
  if (intervalMs === undefined)
    throw new Error(`invalid --interval ${JSON.stringify(values.interval)}`)
  if (intervalMs < 5000) throw new Error('--interval must be at least 5s')
  const env = process.env
  requireLocalDynamoDB(env, values['allow-remote-aws'])

  const notifier = localNotifier(values.notify, env)
  const statusFile = envOr(env, ENV.statusFile, DEFAULTS.statusFile)
  const deps: CheckerDeps = {
    config,
    store: createDynamoStore({
      client: createDynamoClient(),
      table: envOr(env, ENV.table, DEFAULTS.table),
    }),
    prober: createHttpProber(),
    publisher: createFilePublisher(statusFile),
    notifier,
    clock: () => new Date(),
    sleep,
    logger,
  }

  const runOnce = async (): Promise<Error | undefined> => {
    // A run in progress finishes even after Ctrl+C; a second Ctrl+C kills the process.
    const begin = performance.now()
    const { report, error } = await runChecker(deps, AbortSignal.timeout(RUN_TIMEOUT_MS))
    const endpoints = report.snapshot?.endpoints ?? []
    logger.info('run', {
      endpoints: endpoints.length,
      down: endpoints.filter((e) => e.status === 'down').length,
      transitions: report.transitions.length,
      durationMs: Math.trunc(performance.now() - begin),
      statusFile,
    })
    if (error) logger.error('run failed', { error: error.message })
    return error
  }

  if (values.once) {
    const error = await runOnce()
    if (error) throw error
    return
  }

  const stop = new AbortController()
  process.once('SIGINT', () => {
    stop.abort()
    process.once('SIGINT', () => process.exit(130))
  })
  process.once('SIGTERM', () => {
    stop.abort()
  })
  logger.info('checker started', {
    interval: formatDuration(intervalMs),
    endpoints: config.endpoints.length,
  })
  const started = performance.now()
  while (!stop.signal.aborted) {
    await runOnce() // logged; keep going
    const untilNextTick = intervalMs - ((performance.now() - started) % intervalMs)
    await sleep(untilNextTick, stop.signal).catch(() => undefined)
  }
  logger.info('checker stopped')
}

/** "log" logs alerts; "config" also sends them through alerting.notifiers, with secrets from the environment. */
function localNotifier(mode: string, env: NodeJS.ProcessEnv): Notifier {
  const log = createLogNotifier(logger)
  if (mode === 'log') return log
  if (mode !== 'config')
    throw new Error(`--notify must be "log" or "config", not ${JSON.stringify(mode)}`)
  const { notifiers, error } = notifiersFromConfig(
    config.alerting.notifiers,
    createEnvSecrets(env),
    { fetch },
  )
  if (error) throw error
  return combineNotifiers([log, ...notifiers])
}

try {
  await main()
} catch (error) {
  logger.error('checker failed', { error: errorMessage(error) })
  process.exit(1)
}
