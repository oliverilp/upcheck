import { fileURLToPath } from 'node:url'

import { defineConfig, type UserConfig } from 'tsdown'

import { embedConfig } from './build/embed-config.ts'

const configPath = fileURLToPath(new URL('config.yaml', import.meta.url))

// Every build is one self-contained ESM file per entry: all dependencies, the AWS SDK
// included, are bundled in (dynamic imports too), and config.yaml is embedded.
function bundle(entry: string, outDir: string, name: string, options: UserConfig = {}): UserConfig {
  return {
    entry: { [name]: entry },
    outDir,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    fixedExtension: true,
    dts: false,
    plugins: [embedConfig(configPath)],
    deps: { alwaysBundle: [/./], onlyBundle: false },
    outputOptions: { codeSplitting: false },
    ...options,
  }
}

export default defineConfig([
  // Lambda (nodejs24.x, arm64): handler `index.handler` in each folder.
  bundle('src/main/api.lambda.ts', 'dist/api', 'index', { minify: true }),
  bundle('src/main/checker.lambda.ts', 'dist/checker', 'index', { minify: true }),
  // Local processes (`task dev`, `task db:seed`), with source maps.
  bundle('src/main/api.local.ts', 'dist/local', 'api', { sourcemap: true, clean: false }),
  bundle('src/main/checker.local.ts', 'dist/local', 'checker', { sourcemap: true, clean: false }),
  bundle('src/main/devsetup.ts', 'dist/local', 'devsetup', { sourcemap: true, clean: false }),
])
