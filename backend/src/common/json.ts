/**
 * JSON as the Go backend writes it, byte for byte: JSON.stringify, plus the HTML-safe escapes of Go's
 * encoder (<, >, & and the line separators U+2028 and U+2029 become \u003c and so on). They can only
 * occur inside strings, so replacing them in the output is safe. This keeps status.json and API
 * bodies identical between the two backends, and the JSON safe to embed in HTML.
 */
export function encodeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
}
