// Durations as config.yaml and the checker's --interval flag write them: a number and a unit.

const UNIT_MS: Readonly<Record<string, number>> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }

/** "500ms", "2.5s", "1m" or "1h" in milliseconds; null when the text isn't a duration. */
export function parseDuration(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(text)
  const unitMs = UNIT_MS[match?.[2] ?? '']
  return match && unitMs ? Math.round(Number(match[1]) * unitMs) : null
}

/** "500ms" under a second, else seconds: "2.5s", "90s". */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${ms / 1000}s`
}
