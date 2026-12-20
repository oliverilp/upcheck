// config.yaml: the monitored endpoints and alerting, validated with zod. The builds embed the
// validated config (see build/embed-config.ts), so the composition roots import it from
// 'virtual:upcheck-config' and never read a file at runtime.

export { ConfigError, parseConfig } from './parse.ts'
export {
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
