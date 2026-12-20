// Durations as config.yaml and the --interval flag write them: "10s", "2500ms", "1.5s", "1m".

const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }

/** Parses a number with one unit (ms, s, m or h) into milliseconds; undefined for anything else. */
export function parseDuration(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(text.trim())
  const perUnit = UNIT_MS[match?.[2] ?? '']
  return match && perUnit !== undefined ? Number(match[1]) * perUnit : undefined
}

/** "500ms" under a second, else seconds with at most one decimal: "2.5s", "15s", "90s". */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${Number((ms / 1000).toFixed(1))}s`
}
