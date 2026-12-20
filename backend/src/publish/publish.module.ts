import { S3Client } from '@aws-sdk/client-s3'
import { type DynamicModule, Module } from '@nestjs/common'

import { S3Module } from '../aws/s3.module.ts'
import { ENV, Environment } from '../config/environment.ts'
import { FilePublisher } from './file-publisher.ts'
import { Publisher } from './publisher.ts'
import { S3Publisher } from './s3-publisher.ts'

/** Where status.json goes: a local file for Vite, or the S3 bucket behind CloudFront in Lambda. */
@Module({})
export class PublishModule {
  static toFile(): DynamicModule {
    return {
      module: PublishModule,
      providers: [
        {
          provide: Publisher,
          inject: [Environment],
          useFactory: (env: Environment) => new FilePublisher(env.statusFile),
        },
      ],
      exports: [Publisher],
    }
  }

  static toS3(): DynamicModule {
    return {
      module: PublishModule,
      imports: [S3Module],
      providers: [
        {
          provide: Publisher,
          inject: [S3Client, Environment],
          useFactory: (s3: S3Client, env: Environment) => {
            if (env.bucket === undefined) {
              throw new Error(`${ENV.bucket} is not set`)
            }
            return new S3Publisher(s3, env.bucket, env.statusKey)
          },
        },
      ],
      exports: [Publisher],
    }
  }
}
