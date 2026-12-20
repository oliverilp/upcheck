import { type DynamicModule, Module } from '@nestjs/common'

import { ConfigModule } from '../config/config.module.ts'
import { NotifyModule, type NotifyMode } from '../notify/notify.module.ts'
import { ProbeModule } from '../probe/probe.module.ts'
import { PublishModule } from '../publish/publish.module.ts'
import { StoreModule } from '../store/store.module.ts'
import { CheckerService } from './checker.service.ts'

/**
 * The checker. The two entry points differ only in where status.json and alerts go, so each picks
 * its providers here, like a Spring profile.
 */
@Module({})
export class CheckerModule {
  /** In Lambda: status.json to S3, alerts through alerting.notifiers with secrets from SSM. */
  static forLambda(): DynamicModule {
    return CheckerModule.with([PublishModule.toS3(), NotifyModule.forLambda()])
  }

  /** Locally: status.json to a file for Vite, alerts logged (and sent, with notify: 'config'). */
  static forLocal(options: { notify: NotifyMode }): DynamicModule {
    return CheckerModule.with([PublishModule.toFile(), NotifyModule.forLocal(options.notify)])
  }

  private static with(imports: DynamicModule[]): DynamicModule {
    return {
      module: CheckerModule,
      imports: [ConfigModule, StoreModule, ProbeModule, ...imports],
      providers: [CheckerService],
      exports: [CheckerService],
    }
  }
}
