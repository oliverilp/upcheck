import { once } from 'node:events'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { type Http2SecureServer, createSecureServer } from 'node:http2'
import { createServer as createHttpsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import type { Endpoint } from '../config/app-config.ts'
import type { CheckResult } from '../domain/monitor.ts'
import { FailureReason } from './failure-reason.ts'
import { HttpProber, MAX_BODY_BYTES, USER_AGENT } from './http-prober.ts'
import { EXPIRED_CERTIFICATE, VALID_CERTIFICATE } from './testing/certificates.ts'

const RUN_AT = new Date('2026-12-20T10:00:00Z')

type Handler = (request: IncomingMessage, response: ServerResponse) => void

const servers: { close(): unknown; closeAllConnections?(): void }[] = []
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
})

async function listen(
  server: Server | Http2SecureServer,
  scheme: 'http' | 'https',
): Promise<string> {
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `${scheme}://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const serve = (handler: Handler) => listen(createServer(handler), 'http')
const serveTls = (handler: Handler, certificate = VALID_CERTIFICATE) =>
  listen(createHttpsServer(certificate, handler), 'https')

function endpoint(url: string, changes: Partial<Endpoint> = {}): Endpoint {
  return {
    id: 'ep',
    name: 'EP',
    group: 'G',
    url,
    method: 'GET',
    expectedStatus: [{ min: 200, max: 399 }],
    timeoutMs: 2000,
    keyword: '',
    ...changes,
  }
}

/** Runs one check and asserts that the reason never leaks the target's address. */
async function probe(
  target: Endpoint,
  prober = new HttpProber(),
  signal?: AbortSignal,
): Promise<CheckResult> {
  const result = await prober.probe(target, RUN_AT, signal)
  expect(result.endpointId).toBe('ep')
  expect(result.at).toBe(RUN_AT)
  const { host, hostname } = URL.canParse(target.url)
    ? new URL(target.url)
    : { host: '', hostname: '' }
  for (const secret of [target.url, host, hostname].filter(Boolean)) {
    expect(result.reason).not.toContain(secret)
  }
  return result
}

const trusting = (certificate = VALID_CERTIFICATE) => new HttpProber({ ca: certificate.cert })

describe('HttpProber', () => {
  it('passes a 200 and sends its user agent', async () => {
    let seen: { userAgent?: string; method?: string } = {}
    const url = await serve((request, response) => {
      seen = { userAgent: request.headers['user-agent'], method: request.method }
      response.end('hello')
    })
    const result = await probe(endpoint(url))
    expect(result).toMatchObject({ ok: true, statusCode: 200, reason: '' })
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(seen).toEqual({ userAgent: USER_AGENT, method: 'GET' })
  })

  it('sends HEAD when configured', async () => {
    const url = await serve((request, response) => {
      response.statusCode = request.method === 'HEAD' ? 200 : 405
      response.end()
    })
    expect(await probe(endpoint(url, { method: 'HEAD' }))).toMatchObject({ ok: true })
  })

  it.each([
    { code: 503, expected: undefined, ok: false, reason: 'HTTP 503 Service Unavailable' },
    { code: 502, expected: undefined, ok: false, reason: 'HTTP 502 Bad Gateway' },
    { code: 204, expected: undefined, ok: true, reason: '' },
    { code: 204, expected: [{ min: 200, max: 200 }], ok: false, reason: 'HTTP 204 No Content' },
    { code: 418, expected: [{ min: 418, max: 418 }], ok: true, reason: '' },
    { code: 599, expected: undefined, ok: false, reason: 'HTTP 599' },
  ])('judges status $code against $expected', async ({ code, expected, ok, reason }) => {
    const url = await serve((_, response) => {
      response.statusCode = code
      response.end()
    })
    const target = endpoint(url, expected ? { expectedStatus: expected } : {})
    expect(await probe(target)).toMatchObject({ ok, reason, statusCode: code })
  })

  it("doesn't follow redirects", async () => {
    const url = await serve((request, response) => {
      response.writeHead(request.url === '/' ? 301 : 500, { location: '/broken' }).end()
    })
    expect(await probe(endpoint(url))).toMatchObject({ ok: true, statusCode: 301 })
  })

  it('looks for the keyword in the first MiB of the body, case-sensitively', async () => {
    const big = 'a'.repeat(MAX_BODY_BYTES) + 'needle'
    const url = await serve((request, response) => {
      response.end(request.url === '/big' ? big : '<html>status: pong</html>')
    })
    expect(await probe(endpoint(url, { keyword: 'pong' }))).toMatchObject({ ok: true })
    expect(await probe(endpoint(url, { keyword: 'PONG' }))).toMatchObject({
      ok: false,
      reason: FailureReason.keywordMissing,
    })
    expect(await probe(endpoint(`${url}/big`, { keyword: 'needle' }))).toMatchObject({
      ok: false,
      reason: FailureReason.keywordMissing,
    })
  })

  it('times out after the endpoint timeout', async () => {
    const url = await serve(() => undefined) // never answers
    const result = await probe(endpoint(url, { timeoutMs: 1000 }))
    expect(result).toMatchObject({ ok: false, reason: 'Timed out after 1s', statusCode: 0 })
    expect(result.latencyMs).toBeGreaterThanOrEqual(900)
    expect(result.latencyMs).toBeLessThan(2000)
  })

  it('reports a refused connection', async () => {
    const server = createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    server.close()
    expect(await probe(endpoint(`http://127.0.0.1:${port}`))).toMatchObject({
      ok: false,
      reason: FailureReason.connectionRefused,
      statusCode: 0,
    })
  })

  it('opens a new connection for every check', async () => {
    const server = createServer((_, response) => response.end('ok'))
    let connections = 0
    server.on('connection', () => connections++)
    const url = await listen(server, 'http')
    await probe(endpoint(url))
    await probe(endpoint(url))
    expect(connections).toBe(2)
  })

  describe('TLS', () => {
    it("doesn't trust a self-signed certificate", async () => {
      const url = await serveTls((_, response) => response.end())
      expect(await probe(endpoint(url))).toMatchObject({
        ok: false,
        reason: FailureReason.certificateUntrusted,
      })
    })

    it('passes with a trusted certificate', async () => {
      const url = await serveTls((_, response) => response.end())
      expect(await probe(endpoint(url), trusting())).toMatchObject({ ok: true })
    })

    it('reports a certificate for another hostname', async () => {
      // The certificate is for 127.0.0.1 and example.com, not "localhost".
      const url = await serveTls((_, response) => response.end())
      const target = endpoint(url.replace('127.0.0.1', 'localhost'))
      expect(await probe(target, trusting())).toMatchObject({
        ok: false,
        reason: FailureReason.certificateHostname,
      })
    })

    it('reports an expired certificate', async () => {
      const url = await serveTls((_, response) => response.end(), EXPIRED_CERTIFICATE)
      expect(await probe(endpoint(url), trusting(EXPIRED_CERTIFICATE))).toMatchObject({
        ok: false,
        reason: FailureReason.certificateExpired,
      })
    })

    it('reports TLS spoken to a plain HTTP port', async () => {
      const url = await serve((_, response) => response.end())
      expect(await probe(endpoint(url.replace('http:', 'https:')))).toMatchObject({
        ok: false,
        reason: FailureReason.tlsHandshake,
      })
    })

    it('reports plain HTTP spoken to a TLS port', async () => {
      // Node's TLS server closes the connection (other servers answer 400).
      const url = await serveTls((_, response) => response.end())
      expect(await probe(endpoint(url.replace('https:', 'http:')))).toMatchObject({
        ok: false,
        reason: FailureReason.connectionClosed,
      })
    })

    it('uses HTTP/2 when the server offers it', async () => {
      let httpVersion = ''
      const server = createSecureServer(
        { ...VALID_CERTIFICATE, allowHTTP1: false },
        (request, response) => {
          httpVersion = request.httpVersion
          response.end('ok')
        },
      )
      const url = await listen(server, 'https')
      expect(await probe(endpoint(url, { keyword: 'ok' }), trusting())).toMatchObject({ ok: true })
      expect(httpVersion).toBe('2.0')
    })
  })

  it('reports a cancelled run', async () => {
    const url = await serve((_, response) => response.end())
    const run = new AbortController()
    run.abort()
    expect(await probe(endpoint(url), new HttpProber(), run.signal)).toMatchObject({
      ok: false,
      reason: FailureReason.cancelled,
    })
  })

  it("reports the run's time limit as a timeout", async () => {
    const url = await serve(() => undefined)
    const result = await probe(
      endpoint(url, { timeoutMs: 5000 }),
      new HttpProber(),
      AbortSignal.timeout(300),
    )
    expect(result.reason).toBe('Timed out after 300ms')
  })

  it('reports a URL it cannot request', async () => {
    expect(await probe(endpoint('http://[::1'))).toMatchObject({
      ok: false,
      reason: FailureReason.invalidRequest,
    })
  })
})
