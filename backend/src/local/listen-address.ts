/** Where the local API listens. */
export interface ListenAddress {
  readonly host: string
  readonly port: number
}

/**
 * Reads a Go-style listen address (UPCHECK_API_ADDR): ":8080" (every interface), "127.0.0.1:8080"
 * or "[::1]:8080".
 */
export function parseListenAddress(addr: string): ListenAddress {
  const colon = addr.lastIndexOf(':')
  const port = Number(addr.slice(colon + 1))
  if (
    colon === -1 ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65_535 ||
    addr.slice(colon + 1) === ''
  ) {
    throw new Error(`invalid listen address ${JSON.stringify(addr)}: want host:port or :port`)
  }
  const host = addr.slice(0, colon).replace(/^\[(.*)\]$/, '$1')
  return { host: host === '' ? '::' : host, port }
}
