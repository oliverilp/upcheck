/**
 * Parses a query string the way Go's url.ParseQuery does, so that both backends read the same
 * parameters from the same URL: pairs split on "&" only, a pair containing ";" or a bad
 * %-escape is dropped, "+" is a space, and the first value of a repeated key wins.
 */
export function parseGoQuery(query: string): Record<string, string> {
  const params = new Map<string, string>()
  for (const pair of query.split('&')) {
    if (pair === '' || pair.includes(';')) {
      continue
    }
    const separator = pair.indexOf('=')
    const key = unescapeQuery(separator === -1 ? pair : pair.slice(0, separator))
    const value = unescapeQuery(separator === -1 ? '' : pair.slice(separator + 1))
    if (key === null || value === null || params.has(key)) {
      continue
    }
    params.set(key, value)
  }
  // fromEntries defines own properties, so even a key named "__proto__" is just a key.
  return Object.fromEntries(params)
}

/** Go's url.QueryUnescape: "+" is a space, %XX a byte; null for a malformed escape. */
function unescapeQuery(text: string): string | null {
  const bytes: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '%') {
      const hex = text.slice(i + 1, i + 3)
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
        return null
      }
      bytes.push(Number.parseInt(hex, 16))
      i += 2
    } else if (char === '+') {
      bytes.push(0x20)
    } else {
      bytes.push(...Buffer.from(char ?? '', 'utf8'))
    }
  }
  return Buffer.from(bytes).toString('utf8')
}
