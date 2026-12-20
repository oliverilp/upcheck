import { GenericContainer } from 'testcontainers'
import type { TestProject } from 'vitest/node'

/** The same image as docker-compose.yml. */
const IMAGE = 'amazon/dynamodb-local:3.3.0'

declare module 'vitest' {
  export interface ProvidedContext {
    /** DynamoDB Local's URL, for the integration tests (see test/dynamodb-local.ts). */
    dynamoDbEndpoint: string
  }
}

/** Starts one DynamoDB Local container for the integration test run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new GenericContainer(IMAGE).withExposedPorts(8000).start()
  project.provide(
    'dynamoDbEndpoint',
    `http://${container.getHost()}:${container.getMappedPort(8000)}`,
  )
  return async () => {
    await container.stop()
  }
}
