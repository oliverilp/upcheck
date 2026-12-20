import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { Module } from '@nestjs/common'

import { AWS_MAX_ATTEMPTS } from './aws-client-options.ts'

/**
 * The document client converts between JavaScript values and DynamoDB attribute values; the store
 * uses it. Undefined properties (an optional attribute that isn't set) are left out of the item.
 */
export function createDocumentClient(client: DynamoDBClient): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } })
}

/**
 * The DynamoDB clients: the low-level one (table administration) and the document client.
 *
 * The SDK reads the region and credentials from the environment (or the Lambda role), and
 * AWS_ENDPOINT_URL_DYNAMODB points it at DynamoDB Local. There is no special code path for that.
 */
@Module({
  providers: [
    {
      provide: DynamoDBClient,
      useFactory: () => new DynamoDBClient({ maxAttempts: AWS_MAX_ATTEMPTS }),
    },
    { provide: DynamoDBDocumentClient, inject: [DynamoDBClient], useFactory: createDocumentClient },
  ],
  exports: [DynamoDBClient, DynamoDBDocumentClient],
})
export class DynamoDbModule {}
