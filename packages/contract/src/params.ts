import * as z from 'zod/mini'

/**
 * An optional whole-number query parameter from 1 to `max`, `fallback` when it is absent.
 * Only plain digits are accepted, at most 4 of them: "+5", "1.5", "-1" and "" are invalid.
 * Every failure has the same message, for example "days must be between 1 and 90".
 */
export function boundedIntParam(name: string, max: number, fallback: number) {
  const error = `${name} must be between 1 and ${max}`
  const digits = z.string({ error }).check(z.regex(/^[0-9]{1,4}$/, error))
  const inRange = z.number().check(z.gte(1, error), z.lte(max, error))
  return z._default(z.pipe(digits, z.pipe(z.transform(Number), inRange)), fallback)
}
