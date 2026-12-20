// Durations written the way config.yaml writes them ("10s", "2500ms", "1m30s"), in the same
// format as Go's time.ParseDuration and Duration.String, so messages read the same as before.

const NANOS_PER_UNIT: Record<string, number> = {
  ns: 1,
  us: 1e3,
  µs: 1e3, // U+00B5 micro sign
  μs: 1e3, // U+03BC Greek mu
  ms: 1e6,
  s: 1e9,
  m: 60e9,
  h: 3600e9,
}

/**
 * Parses a duration such as "10s", "2500ms", "1.5s" or "1m30s" into milliseconds. Returns
 * undefined for anything else, including a number without a unit ("10"); "0" is zero.
 */
export function parseDuration(text: string): number | undefined {
  if (text === '0' || text === '+0' || text === '-0') return 0
  const match = /^([-+]?)((?:(?:\d+\.?\d*|\.\d+)(?:ns|us|µs|μs|ms|s|m|h))+)$/.exec(text)
  if (!match) return undefined
  const [, sign, body = ''] = match
  let nanos = 0
  for (const [, amount, unit] of body.matchAll(/(\d+\.?\d*|\.\d+)(ns|us|µs|μs|ms|s|m|h)/g)) {
    nanos += Number(amount) * (NANOS_PER_UNIT[unit ?? ''] ?? Number.NaN)
  }
  if (!Number.isFinite(nanos)) return undefined
  return (sign === '-' ? -nanos : nanos) / 1e6
}

/** Formats milliseconds like Go's Duration.String: "2.5s", "10s", "1m0s", "500ms", "0s". */
export function formatDuration(ms: number): string {
  let nanos = Math.round(ms * 1e6)
  if (nanos === 0) return '0s'
  const sign = nanos < 0 ? '-' : ''
  nanos = Math.abs(nanos)
  if (nanos < 1e3) return `${sign}${nanos}ns`
  if (nanos < 1e6) return `${sign}${decimal(nanos / 1e3)}µs`
  if (nanos < 1e9) return `${sign}${decimal(nanos / 1e6)}ms`
  const hours = Math.floor(nanos / 3600e9)
  const minutes = Math.floor((nanos % 3600e9) / 60e9)
  const seconds = `${decimal((nanos % 60e9) / 1e9)}s`
  if (hours > 0) return `${sign}${hours}h${minutes}m${seconds}`
  if (minutes > 0) return `${sign}${minutes}m${seconds}`
  return sign + seconds
}

/** Up to 9 decimals without trailing zeros, as Go prints a duration's fraction. */
function decimal(value: number): string {
  return String(Number(value.toFixed(9)))
}
