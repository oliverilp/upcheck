import { defineConfig } from 'vitest/config'

// Two projects: `unit` (pnpm test) needs nothing running; `integration` (pnpm test:integration
// runs both) also starts DynamoDB Local in Docker with Testcontainers.
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'build/**/*.test.ts'],
          exclude: ['**/*.int.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['src/**/*.int.test.ts'],
          globalSetup: ['src/testing/dynamodb-local.ts'],
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
