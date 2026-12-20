import { ConsoleLogger, type LogLevel } from '@nestjs/common'

// Nest's own start-up lines ("Mapped {/api/history, GET} route", "... dependencies initialized").
// The services log only errors and state changes, so these would be most of the output.
const FRAMEWORK_CONTEXTS = new Set([
  'NestFactory',
  'InstanceLoader',
  'RoutesResolver',
  'RouterExplorer',
  'NestApplication',
  'NestApplicationContext',
])

/**
 * Nest's ConsoleLogger in JSON mode: one JSON object per line. Fields passed after the message are
 * spread into it: `logger.log('state_change', { endpointId: 'immich', to: 'down' })` prints
 * `{"level":"log",...,"message":"state_change","context":"CheckerService","endpointId":"immich","to":"down"}`.
 * CloudWatch and `jq` read it as is. Nest's routine start-up messages are dropped; its warnings
 * and errors are kept.
 */
export class JsonLogger extends ConsoleLogger {
  constructor() {
    super({ json: true, colors: false, flattenParams: true })
  }

  protected override printMessages(
    messages: unknown[],
    context = '',
    logLevel: LogLevel = 'log',
    ...rest: [
      writeStreamType?: 'stdout' | 'stderr',
      errorStack?: unknown,
      params?: Record<string, unknown>,
    ]
  ): void {
    if (logLevel === 'log' && FRAMEWORK_CONTEXTS.has(context)) {
      return
    }
    super.printMessages(messages, context, logLevel, ...rest)
  }
}
