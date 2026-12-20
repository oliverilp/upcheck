import { SSMClient } from '@aws-sdk/client-ssm'
import { Module } from '@nestjs/common'

import { AWS_MAX_ATTEMPTS } from './aws-client-options.ts'

/** The SSM client, for the notifier secrets in Parameter Store. */
@Module({
  providers: [
    { provide: SSMClient, useFactory: () => new SSMClient({ maxAttempts: AWS_MAX_ATTEMPTS }) },
  ],
  exports: [SSMClient],
})
export class SsmModule {}
