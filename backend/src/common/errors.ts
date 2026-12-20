/** The message of anything thrown. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** An error whose message adds context in front of the cause's, like Go's fmt.Errorf("...: %w"). */
export function wrapError(context: string, cause: unknown): Error {
  return new Error(`${context}: ${errorMessage(cause)}`, { cause })
}

/**
 * Joins errors into one, like Go's errors.Join: undefined when there are none, the error itself
 * when there is one, else an AggregateError whose message has one line per error.
 */
export function joinErrors(errors: readonly (Error | undefined)[]): Error | undefined {
  const present = errors.filter((error): error is Error => error !== undefined)
  if (present.length <= 1) {
    return present[0]
  }
  return new AggregateError(present, present.map((error) => error.message).join('\n'))
}

/** Whether the error, or any error in its cause chain or aggregate, matches. */
export function someErrorInChain(error: unknown, matches: (error: unknown) => boolean): boolean {
  const seen = new Set<unknown>()
  const visit = (current: unknown): boolean => {
    if (current === undefined || current === null || seen.has(current)) {
      return false
    }
    seen.add(current)
    if (matches(current)) {
      return true
    }
    if (current instanceof AggregateError && current.errors.some(visit)) {
      return true
    }
    return current instanceof Error && visit(current.cause)
  }
  return visit(error)
}
