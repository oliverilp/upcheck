import * as z from 'zod/mini'

// Building blocks shared by the schemas. zod/mini has the same validation as zod with a
// functional API that tree-shakes, so the web app's entry chunk stays small.

/** An RFC 3339 timestamp. The backend always writes UTC with whole seconds: `2026-12-20T10:30:15Z`. */
export const timestamp = z.iso.datetime({ offset: true })

/** A ratio from 0 to 1, such as an uptime. */
export const ratio = z.number().check(z.gte(0), z.lte(1))

export const nonNegative = () => z.number().check(z.gte(0))
