import * as z from 'zod'

/**
 * An optional count parameter such as ?days=90: missing gives the default; otherwise 1 to 4
 * digits (no sign, no decimals) between 1 and max. Every failure has the same message.
 */
export function countParam(name: string, defaultValue: number, max: number) {
  const message = `${name} must be between 1 and ${max}`
  return z
    .string()
    .optional()
    .transform((raw, context) => {
      if (raw === undefined) {
        return defaultValue
      }
      const value = Number(raw)
      if (!/^\d{1,4}$/.test(raw) || value < 1 || value > max) {
        context.addIssue({ code: 'custom', message })
        return z.NEVER
      }
      return value
    })
}
