import { SSMClient } from '@aws-sdk/client-ssm'
import { type DynamicModule, Module } from '@nestjs/common'

import { SsmModule } from '../aws/ssm.module.ts'
import { Environment } from '../config/environment.ts'
import { EnvSecretsSource } from './env-secrets-source.ts'
import { SecretsSource } from './secrets.ts'
import { SsmSecretsSource } from './ssm-secrets-source.ts'

/**
 * The notifier credentials. Like a Spring profile, the entry point picks the source: environment
 * variables for a local run, SSM Parameter Store in Lambda.
 */
@Module({})
export class SecretsModule {
  static fromEnvironment(): DynamicModule {
    return {
      module: SecretsModule,
      providers: [{ provide: SecretsSource, useFactory: () => new EnvSecretsSource(process.env) }],
      exports: [SecretsSource],
    }
  }

  static fromSsm(): DynamicModule {
    return {
      module: SecretsModule,
      imports: [SsmModule],
      providers: [
        {
          provide: SecretsSource,
          inject: [SSMClient, Environment],
          useFactory: (ssm: SSMClient, env: Environment) =>
            new SsmSecretsSource(ssm, env.ssmPrefix),
        },
      ],
      exports: [SecretsSource],
    }
  }
}
