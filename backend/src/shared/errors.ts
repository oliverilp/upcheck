/** The message of anything thrown. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A new error "<context>: <message of cause>" that keeps the cause. */
export function wrapError(context: string, cause: unknown): Error {
  return new Error(`${context}: ${errorMessage(cause)}`, { cause })
}

/** One error that lists several, one per line (like Go's errors.Join). */
export function joinErrors(errors: readonly Error[]): AggregateError {
  return new AggregateError(errors, errors.map((error) => error.message).join('\n'))
}
