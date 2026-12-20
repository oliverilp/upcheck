// The checker on this machine (`task dev:checker`): runs in a loop, reads config.yaml
// (UPCHECK_CONFIG_FILE) again at the start of every run, writes status.json to a file for
// Vite, logs alerts instead of sending them unless --notify=config, and refuses to run
// unless AWS_ENDPOINT_URL_DYNAMODB points at a local DynamoDB (override with
// --allow-remote-aws).

import { parseArgs } from 'node:util'

import {
  createDynamoClient,
  createLogger,
  DEFAULTS,
  ENV,
  envOr,
  requireLocalDynamoDB,
} from '../aws/index.ts'
import { RUN_TIMEOUT_MS, runChecker, type CheckerDeps } from '../checker/index.ts'
import { createConfigReloader, fileConfigSource, type Config } from '../config/index.ts'
import {
  combineNotifiers,
  createHoldingNotifier,
  createLogNotifier,
  notifiersFromConfig,
  type Notifier,
} from '../notify/index.ts'
import { createHttpProber } from '../probe/index.ts'
import { createFilePublisher } from '../publish/index.ts'
import { createEnvSecrets } from '../secrets/index.ts'
import {
  errorMessage,
  formatDuration,
  joinErrors,
  parseDuration,
  sleep,
  wrapError,
} from '../shared/index.ts'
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
  if (!['log', 'config'].includes(values.notify)) {
    throw new Error(`--notify must be "log" or "config", not ${JSON.stringify(values.notify)}`)
  }

  const configFile = envOr(env, ENV.configFile, DEFAULTS.configFile)
  const loadConfig = createConfigReloader(fileConfigSource(configFile))
  // Fail fast on a missing or invalid config at startup; later runs keep the last good one.
  const first = await loadConfig()
  if (first.config === undefined) throw first.error ?? new Error('no config')

  const statusFile = envOr(env, ENV.statusFile, DEFAULTS.statusFile)
  const deps: Omit<CheckerDeps, 'config' | 'notifier'> = {
    store: createDynamoStore({
      client: createDynamoClient(),
      table: envOr(env, ENV.table, DEFAULTS.table),
    }),
    prober: createHttpProber(),
    publisher: createFilePublisher(statusFile),
    clock: () => new Date(),
    sleep,
    logger,
  }

  const runOnce = async (): Promise<Error | undefined> => {
    // A run in progress finishes even after Ctrl+C; a second Ctrl+C kills the process.
    const begin = performance.now()
    const signal = AbortSignal.timeout(RUN_TIMEOUT_MS)
    const { config, error: configError } = await loadConfig(signal)
    if (config === undefined) throw configError ?? new Error('no config')
    const setup = localNotifier(values.notify, config, env)
    const run = await runChecker({ ...deps, config, notifier: setup.notifier }, signal)
    const errors = [configError, setup.error, run.error].filter((e) => e !== undefined)
    const error = errors.length > 0 ? joinErrors(errors) : undefined
    const endpoints = run.report.snapshot?.endpoints ?? []
    logger.info('run', {
      endpoints: endpoints.length,
      down: endpoints.filter((e) => e.status === 'down').length,
      transitions: run.report.transitions.length,
      durationMs: Math.trunc(performance.now() - begin),
      configFile,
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
    endpoints: first.config.endpoints.length,
  })
  const started = performance.now()
  while (!stop.signal.aborted) {
    await runOnce() // logged; keep going
    const untilNextTick = intervalMs - ((performance.now() - started) % intervalMs)
    await sleep(untilNextTick, stop.signal).catch(() => undefined)
  }
  logger.info('checker stopped')
}

/**
 * "log" logs alerts; "config" also sends them through alerting.notifiers, with secrets from
 * the environment. Built for every run, so a notifier added to config.yaml applies at once.
 * A missing secret holds the alerts (they stay owed) and fails the run.
 */
function localNotifier(
  mode: string,
  config: Config,
  env: NodeJS.ProcessEnv,
): { notifier: Notifier; error?: Error | undefined } {
  const log = createLogNotifier(logger)
  if (mode === 'log') return { notifier: log }
  const { notifiers, error } = notifiersFromConfig(
    config.alerting.notifiers,
    createEnvSecrets(env),
    { fetch },
  )
  if (error) {
    const wrapped = wrapError('notifier setup', error)
    return { notifier: createHoldingNotifier(wrapped), error: wrapped }
  }
  return { notifier: combineNotifiers([log, ...notifiers]) }
}

try {
  await main()
} catch (error) {
  logger.error('checker failed', { error: errorMessage(error) })
  process.exit(1)
}
