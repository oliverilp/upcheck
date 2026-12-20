/**
 * What the code needs from a logger: one JSON line per call, with a message and attributes.
 * The composition roots pass the Powertools Logger (see aws/logger.ts); tests pass a
 * recording one (see testing/). Only errors and state changes are logged.
 */
export type Logger = {
  info(message: string, attributes?: Record<string, unknown>): void
  error(message: string, attributes?: Record<string, unknown>): void
}
