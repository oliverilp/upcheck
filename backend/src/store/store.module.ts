import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { Module } from '@nestjs/common'

import { DynamoDbModule } from '../aws/dynamodb.module.ts'
import { Environment } from '../config/environment.ts'
import { CheckerStore } from './checker-store.ts'
import { DynamoStore } from './dynamo/dynamo-store.ts'
import { StoreReader } from './store-reader.ts'

/**
 * Storage: the DynamoDB store, bound to both of its roles. The checker injects CheckerStore and the
 * API StoreReader; neither knows it is DynamoDB. Tests override the two tokens with a MemoryStore.
 */
@Module({
  imports: [DynamoDbModule],
  providers: [
    {
      provide: DynamoStore,
      inject: [DynamoDBDocumentClient, Environment],
      useFactory: (db: DynamoDBDocumentClient, env: Environment) =>
        new DynamoStore(db, env.tableName),
    },
    { provide: CheckerStore, useExisting: DynamoStore },
    { provide: StoreReader, useExisting: DynamoStore },
  ],
  exports: [CheckerStore, StoreReader, DynamoStore],
})
export class StoreModule {}
