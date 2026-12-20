// Durations written the way Go writes them ("10s", "2500ms", "1m30s"), because config.yaml uses
// Go's syntax and the public failure reasons ("Timed out after 2.5s") must read exactly as the Go
// backend writes them.

const NANOS_PER: Readonly<Record<string, number>> = {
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
 * Parses a duration like Go's time.ParseDuration: a sequence of decimal numbers with a unit, such
 * as "300ms", "1.5s" or "2h45m". Returns milliseconds, or null when the text isn't a duration.
 */
export function parseGoDuration(text: string): number | null {
  const match = /^([-+]?)(.+)$/.exec(text)
  if (!match) {
    return null
  }
  const [, sign, body = ''] = match
  if (body === '0') {
    return 0
  }
  const part = /(\d*)(?:\.(\d*))?([^\d.]+)/y
  let nanos = 0
  let index = 0
  while (index < body.length) {
    part.lastIndex = index
    const [whole, int = '', frac = '', unit = ''] = part.exec(body) ?? []
    const perUnit = NANOS_PER[unit]
    if (whole === undefined || (int === '' && frac === '') || perUnit === undefined) {
      return null
    }
    nanos += Number(`${int || '0'}.${frac || '0'}`) * perUnit
    index += whole.length
  }
  const ms = nanos / 1e6
  return sign === '-' ? -ms : ms
}

/** Formats milliseconds like Go's time.Duration.String(): "500ms", "2.5s", "1m0s", "1h2m3s". */
export function formatGoDuration(ms: number): string {
  let nanos = Math.round(Math.abs(ms) * 1e6)
  const sign = ms < 0 ? '-' : ''
  if (nanos === 0) {
    return '0s'
  }
  if (nanos < 1e3) {
    return `${sign}${nanos}ns`
  }
  if (nanos < 1e6) {
    return `${sign}${decimal(nanos, 1e3)}µs`
  }
  if (nanos < 1e9) {
    return `${sign}${decimal(nanos, 1e6)}ms`
  }
  const hours = Math.floor(nanos / 3600e9)
  nanos -= hours * 3600e9
  const minutes = Math.floor(nanos / 60e9)
  nanos -= minutes * 60e9
  const seconds = `${decimal(nanos, 1e9)}s`
  if (hours > 0) {
    return `${sign}${hours}h${minutes}m${seconds}`
  }
  return minutes > 0 ? `${sign}${minutes}m${seconds}` : `${sign}${seconds}`
}

/** value / unit as a decimal without trailing zeros ("2.5", "10"). */
function decimal(value: number, unit: number): string {
  const whole = Math.floor(value / unit)
  const fraction = value - whole * unit
  if (fraction === 0) {
    return String(whole)
  }
  const digits = String(unit).length - 1
  return `${whole}.${String(fraction).padStart(digits, '0').replace(/0+$/, '')}`
}
