import { readFile } from 'node:fs/promises'

import { wrapError } from '../shared/index.ts'

import { parseConfig } from './parse.ts'
import type { Config } from './types.ts'

// Where the checker reads config.yaml from at runtime: a file locally, an SSM parameter in
// Lambda. Both are read at the start of every run, so an edit applies on the next run.

/** Reads and validates config.yaml. Rejects with what is wrong and where. */
export type ConfigSource = (signal?: AbortSignal) => Promise<Config>

/** config.yaml from a file. A missing file is an error that says how to create it. */
export function fileConfigSource(path: string): ConfigSource {
  return async (signal) => {
    let text: string
    try {
      text = await readFile(path, { encoding: 'utf8', signal })
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new Error(
          `${path} does not exist: copy config.example.yaml to it (or run \`task setup\`)`,
          { cause: error },
        )
      }
      throw wrapError(`read ${path}`, error)
    }
    try {
      return parseConfig(text)
    } catch (error) {
      throw wrapError(path, error)
    }
  }
}

/** SSM GetParameter, as the SSM config source uses it. */
export type GetParameter = (
  input: { Name: string; WithDecryption: boolean },
  signal?: AbortSignal,
) => Promise<{ Parameter?: { Value?: string | undefined } | undefined }>

/** config.yaml from an SSM parameter (String, or SecureString). */
export function ssmConfigSource({
  getParameter,
  name,
}: {
  getParameter: GetParameter
  name: string
}): ConfigSource {
  return async (signal) => {
    const out = await getParameter({ Name: name, WithDecryption: true }, signal).catch(
      (error: unknown) => {
        throw wrapError(`read SSM parameter ${name}`, error)
      },
    )
    const text = out.Parameter?.Value
    if (text === undefined) throw new Error(`SSM parameter ${name} has no value`)
    try {
      return parseConfig(text)
    } catch (error) {
      throw wrapError(`SSM parameter ${name}`, error)
    }
  }
}

/** The config a run uses, and what went wrong loading it. */
export type ConfigLoad = {
  /** The config just loaded, or the last good one when loading failed; undefined until one has loaded. */
  config?: Config | undefined
  error?: Error | undefined
}

/**
 * Loads the config on every call. When that fails, the last config that loaded is kept and
 * the error returned with it, so a bad edit doesn't stop the checks but still fails the run.
 */
export function createConfigReloader(
  source: ConfigSource,
): (signal?: AbortSignal) => Promise<ConfigLoad> {
  let last: Config | undefined
  return async (signal) => {
    try {
      last = await source(signal)
      return { config: last }
    } catch (cause) {
      const context = last ? 'reload config (still using the last good one)' : 'load config'
      return { config: last, error: wrapError(context, cause) }
    }
  }
}
