import type { Logger } from '../shared/index.ts'

export type LogLine = {
  level: 'info' | 'error'
  message: string
  attributes: Record<string, unknown>
}

/** A Logger that keeps its lines, for assertions. */
export function createRecordingLogger(): Logger & { lines: LogLine[] } {
  const lines: LogLine[] = []
  return {
    lines,
    info(message, attributes = {}) {
      lines.push({ level: 'info', message, attributes })
    },
    error(message, attributes = {}) {
      lines.push({ level: 'error', message, attributes })
    },
  }
}
