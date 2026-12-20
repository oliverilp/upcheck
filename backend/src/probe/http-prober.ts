import { pipeline, type Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'

import { Agent, request } from 'undici'

import { statusMatches } from '../config/index.ts'
import type { CheckResult } from '../domain/index.ts'

import { REASONS, reasonForError, type Abort } from './reasons.ts'
import { statusReason } from './status-text.ts'
import { MAX_BODY_BYTES, USER_AGENT, type Prober } from './types.ts'

export type HttpProberOptions = {
  /** Extra trusted CA certificates (PEM). Tests use it; production trusts the system roots. */
  ca?: string | undefined
  /** A monotonic clock in milliseconds, for the latency. */
  now?: () => number
}

/**
 * The real prober, on undici. Every check opens a fresh connection on its own Agent (no
 * keep-alive, no proxy), so the latency always includes DNS, TCP and TLS; HTTP/2 is used when
 * the server offers it. Redirects are not followed: a 3xx is judged against expectedStatus
 * like any other code. Latency is measured to the response headers.
 */
export function createHttpProber(options: HttpProberOptions = {}): Prober {
  const now = options.now ?? (() => performance.now())

  return {
    async probe(endpoint, at, parentSignal) {
      const result: CheckResult = {
        endpointId: endpoint.id,
        at,
        ok: false,
        latencyMs: 0,
        statusCode: 0,
        reason: '',
      }
      const timeout = AbortSignal.timeout(endpoint.timeoutMs)
      const signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout
      const agent = new Agent({
        allowH2: true,
        maxHeaderSize: MAX_BODY_BYTES,
        // Our own timeout decides; undici's connect timeout only backs it up.
        connect: { timeout: endpoint.timeoutMs + 1000, minVersion: 'TLSv1.2', ca: options.ca },
      })
      const start = now()
      const elapsed = () => now() - start
      let headersMs: number | undefined
      try {
        const response = await request(endpoint.url, {
          dispatcher: agent,
          method: endpoint.method,
          // Like Go's transport: ask for gzip and decompress it before the keyword search.
          headers: { 'user-agent': USER_AGENT, 'accept-encoding': 'gzip' },
          reset: true,
          signal,
        })
        headersMs = elapsed()
        result.latencyMs = Math.floor(headersMs)
        result.statusCode = response.statusCode
        if (!statusMatches(endpoint.expectedStatus, response.statusCode)) {
          response.body.destroy()
          result.reason = statusReason(response.statusCode)
          return result
        }
        if (endpoint.keyword !== '') {
          const gzipped =
            String(response.headers['content-encoding'] ?? '').toLowerCase() === 'gzip'
          const stream = gzipped
            ? pipeline(response.body, createGunzip(), () => undefined)
            : response.body
          const body = await readPrefix(stream, MAX_BODY_BYTES)
          if (!body.includes(Buffer.from(endpoint.keyword))) {
            result.reason = REASONS.keywordMissing
            return result
          }
        } else {
          response.body.destroy()
        }
        result.ok = true
        return result
      } catch (error) {
        if (headersMs === undefined) result.latencyMs = Math.floor(elapsed())
        result.reason = reasonForError(error, elapsed(), abortOf(signal, timeout))
        return result
      } finally {
        await agent.destroy().catch(() => undefined)
      }
    },
  }
}

/** Why the signal fired, if it did: a TimeoutError (ours or the caller's deadline) is a timeout. */
function abortOf(signal: AbortSignal, timeout: AbortSignal): Abort | undefined {
  if (!signal.aborted) return undefined
  if (timeout.aborted) return 'timeout'
  const reason: unknown = signal.reason
  return reason instanceof Error && reason.name === 'TimeoutError' ? 'timeout' : 'cancelled'
}

/** The first `limit` bytes of a stream; the rest is not read. */
async function readPrefix(stream: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let length = 0
  try {
    for await (const chunk of stream) {
      const buffer = chunk as Buffer
      chunks.push(buffer)
      length += buffer.length
      if (length >= limit) break
    }
  } finally {
    stream.destroy()
  }
  return Buffer.concat(chunks).subarray(0, limit)
}
