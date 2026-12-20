import { performance } from 'node:perf_hooks'
import type { Readable } from 'node:stream'
import { Agent, type Dispatcher, request } from 'undici'

import { type Endpoint, statusSetContains } from '../config/app-config.ts'
import type { CheckResult } from '../domain/monitor.ts'
import { FailureReason, failureReason, statusReason, timeoutReason } from './failure-reason.ts'
import type { Prober } from './prober.ts'

/** Identifies upcheck to the monitored services. */
export const USER_AGENT = 'upcheck/1.0'
/** How much of a body is searched for the keyword. */
export const MAX_BODY_BYTES = 1 << 20
const MAX_HEADER_BYTES = 1 << 20

export interface HttpProberOptions {
  /** CA certificates (PEM) to trust instead of Node's bundled roots. For tests. */
  readonly ca?: string | string[]
}

/**
 * The real prober, on undici. Every check opens a fresh connection through its own client, which
 * is closed afterwards, so the latency always includes DNS, TCP and TLS. HTTP/2 is used when the
 * server offers it, no proxy is used, and redirects are not followed: a 3xx is judged against
 * expectedStatus like any other code. Latency is measured to the response headers.
 */
export class HttpProber implements Prober {
  constructor(private readonly options: HttpProberOptions = {}) {}

  async probe(endpoint: Endpoint, at: Date, runSignal?: AbortSignal): Promise<CheckResult> {
    const timeout = AbortSignal.timeout(endpoint.timeoutMs)
    const signal = runSignal ? AbortSignal.any([runSignal, timeout]) : timeout
    const agent = this.newAgent(endpoint.timeoutMs)
    const start = performance.now()
    const elapsedMs = () => performance.now() - start
    const result = (latencyMs: number, statusCode: number, reason: string): CheckResult => ({
      endpointId: endpoint.id,
      at,
      ok: reason === '',
      latencyMs: Math.trunc(latencyMs),
      statusCode,
      reason,
    })

    let response: Dispatcher.ResponseData
    try {
      response = await request(endpoint.url, {
        method: endpoint.method,
        headers: { 'user-agent': USER_AGENT },
        dispatcher: agent,
        signal,
      })
    } catch (error) {
      const latencyMs = elapsedMs()
      await close(agent)
      return result(latencyMs, 0, reasonFor(error, signal, latencyMs))
    }

    const latencyMs = elapsedMs()
    const { statusCode, body } = response
    try {
      if (!statusSetContains(endpoint.expectedStatus, statusCode)) {
        return result(latencyMs, statusCode, statusReason(statusCode))
      }
      if (endpoint.keyword !== '') {
        const text = await readUpTo(body, MAX_BODY_BYTES)
        if (!text.includes(endpoint.keyword)) {
          return result(latencyMs, statusCode, FailureReason.keywordMissing)
        }
      }
      return result(latencyMs, statusCode, '')
    } catch (error) {
      return result(latencyMs, statusCode, reasonFor(error, signal, elapsedMs()))
    } finally {
      body.destroy()
      await close(agent)
    }
  }

  private newAgent(timeoutMs: number): Agent {
    return new Agent({
      allowH2: true,
      maxHeaderSize: MAX_HEADER_BYTES,
      connect: {
        // The check's own timeout (an AbortSignal) is what ends a slow connect.
        timeout: timeoutMs + 1000,
        minVersion: 'TLSv1.2',
        maxCachedSessions: 0,
        ...(this.options.ca ? { ca: this.options.ca } : {}),
      },
    })
  }
}

/**
 * The reason for a failed request. When the check's signal fired, its reason says which:
 * a TimeoutError (the endpoint's timeout or the run's time limit) or a cancelled run.
 */
function reasonFor(error: unknown, signal: AbortSignal, elapsedMs: number): string {
  if (signal.aborted) {
    const reason: unknown = signal.reason
    return reason instanceof DOMException && reason.name === 'TimeoutError'
      ? timeoutReason(elapsedMs)
      : FailureReason.cancelled
  }
  return failureReason(error, elapsedMs)
}

/** Reads at most `limit` bytes of a body. */
async function readUpTo(body: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    chunks.push(chunk as Buffer)
    size += (chunk as Buffer).length
    if (size >= limit) {
      break
    }
  }
  return Buffer.concat(chunks).subarray(0, limit)
}

/** Closes the check's connection. A failure to close doesn't change the check's result. */
async function close(agent: Agent): Promise<void> {
  await agent.destroy().catch(() => undefined)
}
