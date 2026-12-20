/**
 * JSON as Go's encoding/json writes it: like JSON.stringify, but with <, >, &, U+2028 and
 * U+2029 escaped (\u003c ...), so status.json and the API bodies are byte-identical to the
 * Go version's. These characters only ever appear inside strings, so the replacement is safe.
 */
export function toGoJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}
