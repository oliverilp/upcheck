import { DynamoDBClient } from '@aws-sdk/client-dynamodb'

/** A DynamoDB client for DynamoDB Local with dummy credentials, for the integration tests. */
export function localDynamoClient(endpoint: string): DynamoDBClient {
  return new DynamoDBClient({
    endpoint,
    region: 'eu-north-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    maxAttempts: 5,
  })
}
