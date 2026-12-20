import { describe, expect, it } from 'vitest'

import { FailureReason, failureReason, roundDurationMs, statusReason } from './failure-reason.ts'

const HOST = 'secret.home.internal'

/** An error like Node's or undici's, with the address in its message. */
function nodeError(code: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(`${code} https://${HOST}/x 10.0.0.9:443`), { code, ...extra })
}

function fetchFailed(cause: unknown): Error {
  return new TypeError(`fetch failed for https://${HOST}/x`, { cause })
}

describe('failureReason', () => {
  it.each([
    [nodeError('UND_ERR_CONNECT_TIMEOUT'), 'Timed out after 10s'],
    [new DOMException(`timed out reaching ${HOST}`, 'TimeoutError'), 'Timed out after 10s'],
    [new DOMException(`aborted ${HOST}`, 'AbortError'), FailureReason.cancelled],
    [nodeError('ENOTFOUND', { syscall: 'getaddrinfo', hostname: HOST }), FailureReason.dnsNotFound],
    [nodeError('EAI_AGAIN', { syscall: 'getaddrinfo', hostname: HOST }), FailureReason.dnsFailed],
    [nodeError('ESERVFAIL', { syscall: 'getaddrinfo' }), FailureReason.dnsFailed],
    [nodeError('ECONNREFUSED'), FailureReason.connectionRefused],
    [
      new AggregateError([nodeError('ECONNREFUSED'), nodeError('ECONNREFUSED')], HOST),
      FailureReason.connectionRefused,
    ],
    [fetchFailed(nodeError('ECONNRESET')), FailureReason.connectionReset],
    [nodeError('EHOSTUNREACH'), FailureReason.hostUnreachable],
    [nodeError('ENETUNREACH'), FailureReason.networkUnreachable],
    [nodeError('CERT_HAS_EXPIRED'), FailureReason.certificateExpired],
    [nodeError('CERT_NOT_YET_VALID'), FailureReason.certificateExpired],
    [nodeError('ERR_TLS_CERT_ALTNAME_INVALID', { host: HOST }), FailureReason.certificateHostname],
    [nodeError('DEPTH_ZERO_SELF_SIGNED_CERT'), FailureReason.certificateUntrusted],
    [nodeError('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), FailureReason.certificateUntrusted],
    [nodeError('CERT_REVOKED'), FailureReason.certificateInvalid],
    [nodeError('ERR_SSL_WRONG_VERSION_NUMBER'), FailureReason.tlsHandshake],
    [nodeError('EPROTO'), FailureReason.tlsHandshake],
    [nodeError('UND_ERR_SOCKET'), FailureReason.connectionClosed],
    [nodeError('HPE_INVALID_CONSTANT'), FailureReason.malformed],
    [nodeError('UND_ERR_INVALID_ARG'), FailureReason.invalidRequest],
    [new Error(`something new at ${HOST}`), FailureReason.requestFailed],
    ['not even an error', FailureReason.requestFailed],
  ])('maps %o to a fixed reason', (error, want) => {
    const reason = failureReason(error, 10_003)
    expect(reason).toBe(want)
    expect(reason).not.toContain(HOST)
    expect(reason).not.toContain('10.0.0.9')
  })
})

describe('statusReason', () => {
  it("uses Go's reason phrases", () => {
    expect(statusReason(502)).toBe('HTTP 502 Bad Gateway')
    expect(statusReason(413)).toBe('HTTP 413 Request Entity Too Large')
    expect(statusReason(418)).toBe("HTTP 418 I'm a teapot")
    expect(statusReason(599)).toBe('HTTP 599')
  })
})

describe('roundDurationMs', () => {
  it.each([
    [2549, 2500],
    [1001, 1000],
    [10_400, 10_000],
    [14_600, 15_000],
  ])('rounds %i ms to %i ms', (ms, want) => {
    expect(roundDurationMs(ms)).toBe(want)
  })
})
