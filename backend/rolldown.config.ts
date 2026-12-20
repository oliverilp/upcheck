import { defineConfig, type RolldownOptions } from 'rolldown'

import { embeddedConfig } from './build/embedded-config.plugin.ts'

// One ESM file per program. The Lambda bundles (dist/api, dist/checker) are self-contained, AWS
// SDK included, so the zip is just index.mjs; Lambda's handler setting is "index.handler".

/**
 * Optional packages Nest and its integrations import lazily, only for features upcheck doesn't use
 * (microservices, websockets, class-validator, Express, Swagger, Fastify plugins). They stay
 * dynamic imports of packages that aren't installed, so they fail only if something calls them.
 */
const OPTIONAL_PACKAGES = [
  '@nestjs/microservices',
  '@nestjs/websockets',
  '@nestjs/platform-express',
  '@nestjs/swagger',
  'class-validator',
  'class-transformer',
  'file-type',
  '@fastify/static',
  '@fastify/view',
  '@fastify/multipart',
  '@fastify/cors',
]

function isOptional(id: string): boolean {
  return OPTIONAL_PACKAGES.some((name) => id === name || id.startsWith(`${name}/`))
}

function program(input: string, file: string): RolldownOptions {
  return {
    input,
    platform: 'node',
    // Decorators and their metadata are compiled as tsconfig.json says (legacy decorators with
    // design:paramtypes), which is what Nest's dependency injection reads.
    tsconfig: 'tsconfig.json',
    external: isOptional,
    plugins: [embeddedConfig()],
    output: {
      file,
      format: 'esm',
      codeSplitting: false,
      sourcemap: true,
      minify: true,
      // Nest names providers, modules and loggers after their classes.
      keepNames: true,
      // Fastify and other CommonJS dependencies call require() for Node's built-in modules.
      banner:
        "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
    },
  }
}

export default defineConfig([
  program('src/lambda/api.handler.ts', 'dist/api/index.mjs'),
  program('src/lambda/checker.handler.ts', 'dist/checker/index.mjs'),
  program('src/local/api.main.ts', 'dist/local/api.mjs'),
  program('src/local/checker.main.ts', 'dist/local/checker.mjs'),
  program('src/local/devsetup.main.ts', 'dist/local/devsetup.mjs'),
])
