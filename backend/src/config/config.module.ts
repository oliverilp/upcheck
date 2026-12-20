import { Global, Module } from '@nestjs/common'

import { Clock } from '../common/clock.ts'
import { SystemClock } from '../common/system-clock.ts'
import { AppConfig } from './app-config.ts'
import { loadEmbeddedConfig } from './embedded-config.ts'
import { Environment } from './environment.ts'

/**
 * What the app runs with: the embedded config.yaml (AppConfig), the environment variables
 * (Environment) and the clock. Global, so every feature module can inject them.
 */
@Global()
@Module({
  providers: [
    { provide: AppConfig, useFactory: () => loadEmbeddedConfig() },
    { provide: Environment, useFactory: () => new Environment(process.env) },
    { provide: Clock, useClass: SystemClock },
  ],
  exports: [AppConfig, Environment, Clock],
})
export class ConfigModule {}
