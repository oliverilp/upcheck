import { readFileSync } from 'node:fs'
import { createServer as createHttpServer, type RequestListener, type Server } from 'node:http'
import { createSecureServer } from 'node:http2'
import { createServer as createHttpsServer } from 'node:https'
import { createServer as createTcpServer, type AddressInfo } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import type { Endpoint } from '../config/index.ts'

import { createHttpProber, MAX_BODY_BYTES, REASONS, reasonForError, USER_AGENT } from './index.ts'

const cert = readFileSync(new URL('testdata/test-cert.pem', import.meta.url), 'utf8')
const key = readFileSync(new URL('testdata/test-key.pem', import.meta.url), 'utf8')
const runAt = Date.UTC(2026, 11, 20, 10) / 1000

const servers: { close(): void; closeAllConnections?(): void }[] = []
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
})

async function listen(
  server: Server | ReturnType<typeof createSecureServer> | ReturnType<typeof createTcpServer>,
): Promise<number> {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

async function httpServer(handler: RequestListener): Promise<string> {
  return `http://127.0.0.1:${await listen(createHttpServer(handler))}`
}

function endpoint(url: string, overrides: Partial<Endpoint> = {}): Endpoint {
  return {
    id: 'ep',
    name: 'EP',
    group: 'G',
    url,
    method: 'GET',
    expectedStatus: [{ min: 200, max: 399 }],
    timeoutMs: 2000,
    keyword: '',
    ...overrides,
  }
}

/** Runs one check and asserts the reason never leaks the target's address. */
async function probe(ep: Endpoint, options: Parameters<typeof createHttpProber>[0] = {}) {
  const result = await createHttpProber(options).probe(ep, runAt)
  expect(result).toMatchObject({ endpointId: 'ep', at: runAt })
  const url = new URL(ep.url)
  for (const secret of [ep.url, url.host, url.hostname]) expect(result.reason).not.toContain(secret)
  expect(isFixedReason(result.reason), result.reason).toBe(true)
  return result
}

function isFixedReason(reason: string): boolean {
  return (
    reason === '' ||
    (Object.values(REASONS) as string[]).includes(reason) ||
    /^HTTP \d{3}( [A-Za-z' -]+)?$/.test(reason) ||
    /^Timed out after [\d.]+m?s$/.test(reason)
  )
}

describe('the HTTP prober', () => {
  it('passes a 200 and identifies itself', async () => {
    const seen: { ua?: string | undefined; method?: string | undefined } = {}
    const url = await httpServer((req, res) => {
      seen.ua = req.headers['user-agent']
      seen.method = req.method
      res.end('hello')
    })
    const result = await probe(endpoint(url))
    expect(result).toMatchObject({ ok: true, statusCode: 200, reason: '' })
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(seen).toEqual({ ua: USER_AGENT, method: 'GET' })
  })

  it('sends HEAD', async () => {
    const url = await httpServer((req, res) => {
      res.writeHead(req.method === 'HEAD' ? 200 : 405).end()
    })
    expect((await probe(endpoint(url, { method: 'HEAD' }))).ok).toBe(true)
  })

  it.each([
    {
      name: '503 fails',
      code: 503,
      expected: undefined,
      ok: false,
      reason: 'HTTP 503 Service Unavailable',
    },
    {
      name: '502 fails',
      code: 502,
      expected: undefined,
      ok: false,
      reason: 'HTTP 502 Bad Gateway',
    },
    { name: '204 is up by default', code: 204, expected: undefined, ok: true, reason: '' },
    {
      name: '204 fails a custom set',
      code: 204,
      expected: [{ min: 200, max: 200 }],
      ok: false,
      reason: 'HTTP 204 No Content',
    },
    {
      name: '418 passes a custom set',
      code: 418,
      expected: [{ min: 418, max: 418 }],
      ok: true,
      reason: '',
    },
    { name: 'an unknown code', code: 599, expected: undefined, ok: false, reason: 'HTTP 599' },
  ])('judges status codes: $name', async ({ code, expected, ok, reason }) => {
    const url = await httpServer((_, res) => res.writeHead(code).end())
    const result = await probe(endpoint(url, expected ? { expectedStatus: expected } : {}))
    expect(result).toMatchObject({ ok, reason, statusCode: code })
  })

  it('does not follow redirects', async () => {
    const url = await httpServer((req, res) => {
      if (req.url === '/') res.writeHead(301, { location: '/broken' }).end()
      else res.writeHead(500).end()
    })
    expect(await probe(endpoint(url))).toMatchObject({ ok: true, statusCode: 301 })
  })

  it('searches the first 1 MiB of the body for the keyword', async () => {
    const big = 'a'.repeat(MAX_BODY_BYTES) + 'needle'
    const url = await httpServer((req, res) => {
      expect(req.headers['accept-encoding']).toBeUndefined()
      if (req.url === '/big') res.end(big)
      else res.end('<html>status: pong</html>')
    })
    expect((await probe(endpoint(url, { keyword: 'pong' }))).ok).toBe(true)
    expect(await probe(endpoint(url, { keyword: 'PONG' }))).toMatchObject({
      ok: false,
      reason: REASONS.keywordMissing,
    })
    expect(await probe(endpoint(`${url}/big`, { keyword: 'needle' }))).toMatchObject({
      ok: false,
      reason: REASONS.keywordMissing,
    })
  })

  it('times out', async () => {
    const url = await httpServer(() => undefined) // never answers
    const result = await probe(endpoint(url, { timeoutMs: 1000 }))
    expect(result).toMatchObject({ ok: false, reason: 'Timed out after 1s' })
    expect(result.latencyMs).toBeGreaterThanOrEqual(900)
    expect(result.latencyMs).toBeLessThanOrEqual(2000)
  })

  it('reports a refused connection', async () => {
    const server = createHttpServer()
    const port = await listen(server)
    server.close()
    expect(await probe(endpoint(`http://127.0.0.1:${port}`))).toMatchObject({
      ok: false,
      reason: REASONS.connRefused,
      statusCode: 0,
    })
  })

  it('opens a new connection for every check', async () => {
    const server = createHttpServer((_, res) => res.end('ok'))
    const connections = { count: 0 }
    server.on('connection', () => connections.count++)
    const port = await listen(server)
    const prober = createHttpProber()
    await prober.probe(endpoint(`http://127.0.0.1:${port}`), runAt)
    await prober.probe(endpoint(`http://127.0.0.1:${port}`), runAt)
    expect(connections.count).toBe(2)
  })

  it('checks TLS certificates', async () => {
    const port = await listen(createHttpsServer({ cert, key }, (_, res) => res.end('ok')))
    const url = `https://127.0.0.1:${port}`

    // The test certificate isn't in the system roots.
    expect(await probe(endpoint(url))).toMatchObject({ ok: false, reason: REASONS.certUntrusted })
    expect((await probe(endpoint(url), { ca: cert })).ok).toBe(true)
    // The certificate is for 127.0.0.1 and example.com, not "localhost".
    expect(await probe(endpoint(`https://localhost:${port}`), { ca: cert })).toMatchObject({
      ok: false,
      reason: REASONS.certHostname,
    })

    // Plain HTTP spoken to a TLS port: Node's TLS server hangs up.
    const plainToTls = await probe(endpoint(url.replace('https://', 'http://')))
    expect(plainToTls.ok).toBe(false)
    // TLS spoken to a plain HTTP port.
    const plain = await httpServer((_, res) => res.end())
    expect(await probe(endpoint(plain.replace('http://', 'https://')))).toMatchObject({
      ok: false,
      reason: REASONS.tlsHandshake,
    })
  })

  it('calls a reply that is not HTTP malformed', async () => {
    const server = createTcpServer((socket) => {
      socket.once('data', () => socket.end('SSH-2.0-OpenSSH_9.6\r\nnot http\r\n\r\n'))
    })
    const port = await listen(server)
    expect(await probe(endpoint(`http://127.0.0.1:${port}`))).toMatchObject({
      ok: false,
      reason: REASONS.malformed,
    })
  })

  it('speaks HTTP/2 when the server offers it', async () => {
    const server = createSecureServer({ cert, key, allowHTTP1: false }, (_, res) =>
      res.end('h2 pong'),
    )
    const port = await listen(server)
    const result = await probe(endpoint(`https://127.0.0.1:${port}`, { keyword: 'h2 pong' }), {
      ca: cert,
    })
    expect(result).toMatchObject({ ok: true, statusCode: 200 })
  })

  it('stops when cancelled', async () => {
    const url = await httpServer((_, res) => res.end())
    const controller = new AbortController()
    controller.abort()
    const result = await createHttpProber().probe(endpoint(url), runAt, controller.signal)
    expect(result).toMatchObject({ ok: false, reason: REASONS.cancelled })
  })

  it('reports an invalid request', async () => {
    const result = await probe(endpoint('http://example.com', { method: 'BAD METHOD' as 'GET' }))
    expect(result).toMatchObject({ ok: false, reason: REASONS.invalidRequest })
  })
})

describe('reasonForError', () => {
  const host = 'secret.home.internal'
  const coded = (code: string, extra: object = {}) =>
    Object.assign(new Error(`${code} while talking to https://${host}/x at 10.0.0.9`), {
      code,
      ...extra,
    })
  const wrapped = (cause: unknown) => new TypeError(`fetch failed for ${host}`, { cause })

  it.each([
    [coded('UND_ERR_CONNECT_TIMEOUT'), 'Timed out after 10s'],
    [coded('ABORT_ERR'), REASONS.cancelled],
    [coded('ENOTFOUND', { syscall: 'getaddrinfo', hostname: host }), REASONS.dnsNotFound],
    [coded('EAI_AGAIN', { syscall: 'getaddrinfo', hostname: host }), REASONS.dnsFailed],
    [coded('ECONNREFUSED'), REASONS.connRefused],
    [
      new AggregateError([coded('ECONNREFUSED'), coded('ECONNREFUSED')], `connect to ${host}`),
      REASONS.connRefused,
    ],
    [coded('ECONNRESET'), REASONS.connReset],
    [coded('EHOSTUNREACH'), REASONS.hostUnreachable],
    [coded('ENETUNREACH'), REASONS.netUnreachable],
    [coded('CERT_HAS_EXPIRED'), REASONS.certExpired],
    [coded('CERT_NOT_YET_VALID'), REASONS.certExpired],
    [coded('ERR_TLS_CERT_ALTNAME_INVALID', { host }), REASONS.certHostname],
    [coded('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), REASONS.certUntrusted],
    [coded('DEPTH_ZERO_SELF_SIGNED_CERT'), REASONS.certUntrusted],
    [coded('INVALID_PURPOSE'), REASONS.certInvalid],
    [coded('ERR_SSL_WRONG_VERSION_NUMBER'), REASONS.tlsHandshake],
    [coded('ERR_TLS_HANDSHAKE_TIMEOUT'), REASONS.tlsHandshakeTimeout],
    [coded('UND_ERR_SOCKET'), REASONS.connClosed],
    [coded('HPE_INVALID_CONSTANT'), REASONS.malformed],
    [
      Object.assign(new Error(`bad reply from ${host}`), { name: 'HTTPParserError' }),
      REASONS.malformed,
    ],
    [coded('UND_ERR_INVALID_ARG'), REASONS.invalidRequest],
    [new Error(`something new at ${host}`), REASONS.requestFailed],
    ['not even an error', REASONS.requestFailed],
  ])('maps %s without echoing it', (error, want) => {
    for (const candidate of [error, wrapped(error)]) {
      const reason = reasonForError(candidate, 10_003)
      expect(reason).toBe(want)
      expect(reason).not.toContain(host)
      expect(reason).not.toContain('10.0.0.9')
    }
  })

  it('reports our own timeout and the caller cancelling first', () => {
    expect(reasonForError(coded('ECONNRESET'), 1004, 'timeout')).toBe('Timed out after 1s')
    expect(reasonForError(coded('ECONNRESET'), 1004, 'cancelled')).toBe(REASONS.cancelled)
  })
})
