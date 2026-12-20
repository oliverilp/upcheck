import { GenericContainer, Wait } from 'testcontainers'
import type { TestProject } from 'vitest/node'

// Global setup of the integration tests: one DynamoDB Local container for the whole run, the
// same image as docker-compose.yml. Tests reach it with inject('dynamodbEndpoint').

const IMAGE = 'amazon/dynamodb-local:3.3.0'

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new GenericContainer(IMAGE)
    .withExposedPorts(8000)
    .withWaitStrategy(Wait.forListeningPorts())
    .start()
    .catch((error: unknown) => {
      throw new Error('start DynamoDB Local (is Docker running?)', { cause: error })
    })
  project.provide(
    'dynamodbEndpoint',
    `http://${container.getHost()}:${container.getMappedPort(8000)}`,
  )
  return async () => {
    await container.stop()
  }
}

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- declaration merging needs an interface
  export interface ProvidedContext {
    dynamodbEndpoint: string
  }
}
