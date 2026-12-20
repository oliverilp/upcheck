import { S3Client } from '@aws-sdk/client-s3'
import { Module } from '@nestjs/common'

import { AWS_MAX_ATTEMPTS } from './aws-client-options.ts'

/** The S3 client, for the checker Lambda's status.json. */
@Module({
  providers: [
    { provide: S3Client, useFactory: () => new S3Client({ maxAttempts: AWS_MAX_ATTEMPTS }) },
  ],
  exports: [S3Client],
})
export class S3Module {}
