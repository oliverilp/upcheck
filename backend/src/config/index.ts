// config.yaml: the monitored endpoints, alerting and branding, validated with zod. The
// checker reads it at runtime through a ConfigSource (a file locally, an SSM parameter in
// Lambda) at the start of every run; the API never reads it.

export { ConfigError, parseConfig } from './parse.ts'
export {
  createConfigReloader,
  fileConfigSource,
  ssmConfigSource,
  type ConfigLoad,
  type ConfigSource,
  type GetParameter,
} from './source.ts'
export {
  DEFAULT_SITE_TITLE,
  ENDPOINT_ID_PATTERN,
  LIMITS,
  NOTIFIER_NAMES,
  findEndpoint,
  formatStatusRanges,
  statusMatches,
  type Config,
  type Endpoint,
  type NotifierName,
  type StatusRange,
} from './types.ts'
