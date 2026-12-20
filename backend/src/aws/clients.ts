import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { GetParameterCommand, GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm'

// The AWS clients, configured from the default chain (environment, profile or Lambda
// role). The SDK reads AWS_ENDPOINT_URL_DYNAMODB itself.

/** Up to 5 attempts ride out short throttling of the table's provisioned capacity. */
export function createDynamoClient(): DynamoDBClient {
  return new DynamoDBClient({ maxAttempts: 5 })
}

/** S3 PutObject as a function, for the S3 publisher. */
export function createPutObject() {
  const s3 = new S3Client({})
  return (input: ConstructorParameters<typeof PutObjectCommand>[0], signal?: AbortSignal) =>
    s3.send(new PutObjectCommand(input), { abortSignal: signal })
}

/** SSM GetParameter as a function, for the config parameter. */
export function createGetParameter() {
  const ssm = new SSMClient({})
  return (input: ConstructorParameters<typeof GetParameterCommand>[0], signal?: AbortSignal) =>
    ssm.send(new GetParameterCommand(input), { abortSignal: signal })
}

/** SSM GetParameters as a function, for the SSM secrets. */
export function createGetParameters() {
  const ssm = new SSMClient({})
  return (input: ConstructorParameters<typeof GetParametersCommand>[0], signal?: AbortSignal) =>
    ssm.send(new GetParametersCommand(input), { abortSignal: signal })
}
