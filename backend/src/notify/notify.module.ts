import { type DynamicModule, Logger, Module, type Provider } from '@nestjs/common'

import { AppConfig } from '../config/app-config.ts'
import { wrapError } from '../common/errors.ts'
import { secretKeysFor } from '../secrets/secret-key.ts'
import { SecretsModule } from '../secrets/secrets.module.ts'
import { SecretsSource } from '../secrets/secrets.ts'
import { configuredNotifiers } from './configured-notifiers.ts'
import { LogNotifier } from './log-notifier.ts'
import { MultiNotifier } from './multi-notifier.ts'
import { Notifier } from './notifier.ts'
import { NotifierSetup } from './notifier-setup.ts'

/** Where a checker run's alerts go. */
export type NotifyMode = 'log' | 'config'

/**
 * Alerting. Each entry point picks how, like a Spring profile:
 * - forLocal('log'): alerts are only logged (the local default)
 * - forLocal('config'): logged and sent through alerting.notifiers, secrets from the environment;
 *   a missing secret stops the start-up
 * - forLambda(): sent through alerting.notifiers, secrets from SSM; a failed setup is reported by
 *   every run instead (see NotifierSetup)
 */
@Module({})
export class NotifyModule {
  static forLocal(mode: NotifyMode): DynamicModule {
    if (mode === 'log') {
      return NotifyModule.with([], {
        provide: NotifierSetup,
        useFactory: () => new NotifierSetup(new LogNotifier()),
      })
    }
    return NotifyModule.with([SecretsModule.fromEnvironment()], {
      provide: NotifierSetup,
      inject: [AppConfig, SecretsSource],
      useFactory: async (config: AppConfig, source: SecretsSource) => {
        const secrets = await source.load(secretKeysFor(config.alerting.notifiers))
        const { notifiers, error } = configuredNotifiers(config.alerting.notifiers, secrets)
        if (error) {
          throw error
        }
        return new NotifierSetup(new MultiNotifier([new LogNotifier(), ...notifiers]))
      },
    })
  }

  static forLambda(): DynamicModule {
    return NotifyModule.with([SecretsModule.fromSsm()], {
      provide: NotifierSetup,
      inject: [AppConfig, SecretsSource],
      useFactory: async (config: AppConfig, source: SecretsSource) => {
        const names = config.alerting.notifiers
        let setup: NotifierSetup
        try {
          const { notifiers, error } = configuredNotifiers(
            names,
            await source.load(secretKeysFor(names)),
          )
          setup = new NotifierSetup(
            new MultiNotifier(notifiers),
            error && wrapError('notifier setup', error),
          )
        } catch (error) {
          setup = new NotifierSetup(new MultiNotifier([]), wrapError('notifier setup', error))
        }
        if (setup.error) {
          new Logger(NotifyModule.name).error('notifier setup failed', {
            error: setup.error.message,
          })
        }
        return setup
      },
    })
  }

  private static with(imports: DynamicModule[], setup: Provider): DynamicModule {
    return {
      module: NotifyModule,
      imports,
      providers: [
        setup,
        {
          provide: Notifier,
          inject: [NotifierSetup],
          useFactory: (s: NotifierSetup) => s.notifier,
        },
      ],
      exports: [Notifier, NotifierSetup],
    }
  }
}
