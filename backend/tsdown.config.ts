import { fileURLToPath } from 'node:url'

import { defineConfig, type UserConfig } from 'tsdown'

import { embedConfig } from './build/embed-config.ts'

const configPath = fileURLToPath(new URL('config.yaml', import.meta.url))

// Every build is one self-contained ESM file per entry: all dependencies, the AWS SDK
// included, are bundled in, and config.yaml is embedded.
const common = {
  platform: 'node',
  target: 'node24',
  format: 'esm',
  fixedExtension: true,
  dts: false,
  plugins: [embedConfig(configPath)],
  deps: { alwaysBundle: [/./], onlyBundle: false },
} satisfies UserConfig

export default defineConfig([
  // Lambda (nodejs24.x, arm64): handler `index.handler` in each folder.
  { ...common, entry: { index: 'src/main/api.lambda.ts' }, outDir: 'dist/api', minify: true },
  {
    ...common,
    entry: { index: 'src/main/checker.lambda.ts' },
    outDir: 'dist/checker',
    minify: true,
  },
  // Local processes, the equivalent of `go run`.
  {
    ...common,
    entry: {
      api: 'src/main/api.local.ts',
      checker: 'src/main/checker.local.ts',
      devsetup: 'src/main/devsetup.ts',
    },
    outDir: 'dist/local',
    sourcemap: true,
  },
])
