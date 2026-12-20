// Nest reads constructor parameter types from decorator metadata: load the polyfill first.
import 'reflect-metadata'

import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import { CheckerModule } from '../checker/checker.module.ts'
import { CheckerService } from '../checker/checker.service.ts'
import { errorMessage } from '../common/errors.ts'
import { formatGoDuration, parseGoDuration } from '../common/go-duration.ts'
import { JsonLogger } from '../common/json-logger.ts'
import { AppConfig } from '../config/app-config.ts'
import { loadEmbeddedConfig } from '../config/embedded-config.ts'
import { Environment } from '../config/environment.ts'
import { requireLocalDynamoDb } from '../config/local-guard.ts'
import type { NotifyMode } from '../notify/notify.module.ts'

// The checker locally: runs every --interval (or --once), writes status.json to a file for Vite,
// logs alerts instead of sending them unless --notify=config, and refuses to run unless
// AWS_ENDPOINT_URL_DYNAMODB points at a local DynamoDB.
//
//   node dist/local/checker.mjs [--once] [--interval 1m] [--notify log|config] [--allow-remote-aws]

const MIN_INTERVAL_MS = 5000

Logger.overrideLogger(new JsonLogger())
const logger = new Logger('Checker')

try {
  await main()
} catch (error) {
  logger.error('checker failed', { error: errorMessage(error) })
  process.exitCode = 1
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      once: { type: 'boolean', default: false },
      interval: { type: 'string', default: '1m' },
      notify: { type: 'string', default: 'log' },
      'allow-remote-aws': { type: 'boolean', default: false },
    },
  })
  const intervalMs = parseGoDuration(values.interval)
  if (intervalMs === null) {
    throw new Error(
      `invalid value ${JSON.stringify(values.interval)} for --interval: not a duration like 1m`,
    )
  }
  if (intervalMs < MIN_INTERVAL_MS) {
    throw new Error('--interval must be at least 5s')
  }
  const env = new Environment(process.env)
  requireLocalDynamoDb(env, values['allow-remote-aws'])
  loadEmbeddedConfig() // fail on a bad config before anything else
  if (values.notify !== 'log' && values.notify !== 'config') {
    throw new Error(`--notify must be "log" or "config", not ${JSON.stringify(values.notify)}`)
  }
  const notify: NotifyMode = values.notify

  const app = await NestFactory.createApplicationContext(CheckerModule.forLocal({ notify }), {
    logger: new JsonLogger(),
    abortOnError: false, // throw start-up errors to the caller instead of aborting the process
  })
  const checker = app.get(CheckerService)
  const config = app.get(AppConfig)

  const runOnce = async (): Promise<boolean> => {
    const begin = performance.now()
    const report = await checker.run()
    const endpoints = report.snapshot?.endpoints ?? []
    logger.log('run', {
      endpoints: endpoints.length,
      down: endpoints.filter((endpoint) => endpoint.status === 'down').length,
      transitions: report.transitions.length,
      durationMs: Math.trunc(performance.now() - begin),
      statusFile: env.statusFile,
    })
    if (report.error) {
      logger.error('run failed', { error: report.error.message })
    }
    return report.error === undefined
  }

  if (values.once) {
    const ok = await runOnce()
    await app.close()
    if (!ok) {
      process.exitCode = 1
    }
    return
  }

  // A run in progress finishes after Ctrl+C; a second Ctrl+C ends the process at once.
  const stopping = new AbortController()
  const onSignal = () => {
    if (stopping.signal.aborted) {
      process.exit(130)
    }
    stopping.abort()
  }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  logger.log('checker started', {
    interval: formatGoDuration(intervalMs),
    endpoints: config.endpoints.length,
  })
  while (!stopping.signal.aborted) {
    const started = performance.now()
    await runOnce()
    const wait = Math.max(0, intervalMs - (performance.now() - started))
    await sleep(wait, undefined, { signal: stopping.signal }).catch(() => undefined)
  }
  await app.close()
  logger.log('checker stopped')
}
