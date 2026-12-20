import { Logger as PowertoolsLogger } from '@aws-lambda-powertools/logger'

import type { Logger } from '../shared/index.ts'

/**
 * The JSON logger every entry point uses: Powertools Logger, behind the plain Logger type
 * so features don't depend on it. Services log only errors and state changes, so info is
 * the lowest level that matters.
 */
export function createLogger(serviceName: string): Logger {
  const logger = new PowertoolsLogger({ serviceName, logLevel: 'INFO' })
  return {
    info: (message, attributes = {}) => {
      logger.info(message, attributes)
    },
    error: (message, attributes = {}) => {
      logger.error(message, attributes)
    },
  }
}
