// Nest reads constructor parameter types from decorator metadata: load the polyfill first.
import 'reflect-metadata'

import { type INestApplicationContext, Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { CheckerModule } from '../checker/checker.module.ts'
import { CheckerService } from '../checker/checker.service.ts'
import { joinErrors } from '../common/errors.ts'
import { JsonLogger } from '../common/json-logger.ts'
import { NotifierSetup } from '../notify/notifier-setup.ts'

/**
 * The checker Lambda (EventBridge, every minute): each invocation is one run. The Nest context, and
 * with it the notifier secrets from SSM, is created once per cold start. A failed notifier setup
 * doesn't stop the checks, but fails every invocation, so a broken alert setup can't go unnoticed.
 */
export function createCheckerHandler(createApp: () => Promise<INestApplicationContext>) {
  const logger = new Logger('CheckerLambda')
  let app: Promise<INestApplicationContext> | undefined
  return async (): Promise<void> => {
    app ??= createApp().catch((error: unknown) => {
      app = undefined // the next invocation tries again
      throw error
    })
    const context = await app
    const report = await context.get(CheckerService).run()
    const error = joinErrors([context.get(NotifierSetup).error, report.error])
    if (error) {
      logger.error('run failed', { error: error.message })
      throw error
    }
  }
}

export const handler = createCheckerHandler(() =>
  NestFactory.createApplicationContext(CheckerModule.forLambda(), {
    logger: new JsonLogger(),
    abortOnError: false, // a failed cold start fails the invocation; the next one tries again
  }),
)
