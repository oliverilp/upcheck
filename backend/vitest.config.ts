import { defineConfig } from 'vitest/config'

import { embeddedConfig } from './build/embedded-config.plugin.ts'

// Two projects: `unit` needs nothing but Node; `integration` also starts DynamoDB Local in Docker
// (Testcontainers) for the tests named *.integration.test.ts.
export default defineConfig({
  plugins: [embeddedConfig()],
  test: {
    restoreMocks: true,
    unstubEnvs: true,
    setupFiles: ['test/quiet-nest-logger.setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
          exclude: ['**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['src/**/*.integration.test.ts', 'test/**/*.integration.test.ts'],
          globalSetup: ['test/dynamodb-local.global-setup.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
