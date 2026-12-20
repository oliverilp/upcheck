import configYaml from 'virtual:upcheck-config'

import type { AppConfig } from './app-config.ts'
import { ConfigError, parseConfig } from './config-parser.ts'

/**
 * The configuration embedded at build time (app/config.yaml, the same file the Go backend embeds).
 * A build without the file still succeeds; the programs then stop here with this message.
 */
export function loadEmbeddedConfig(yaml: string | null = configYaml): AppConfig {
  if (yaml === null) {
    throw new ConfigError(
      'app/config.yaml was not embedded: copy app/config.example.yaml to app/config.yaml ' +
        '(or run `task setup`) and rebuild',
    )
  }
  return parseConfig(yaml)
}
