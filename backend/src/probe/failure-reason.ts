import { formatGoDuration } from '../common/go-duration.ts'
import { HTTP_STATUS_TEXT } from './http-status-text.ts'

/**
 * Why a check failed, in fixed words. Incident reasons are public (/api/incidents and alerts), and
 * error messages contain URLs and hostnames that must stay private, so a reason is only ever one
 * of these, "HTTP <code> <text>" or "Timed out after <duration>". Never pass on an error message.
 */
export const FailureReason = {
  keywordMissing: 'Expected keyword not found in response body',
  connectionRefused: 'Connection refused',
  connectionReset: 'Connection reset by peer',
  connectionClosed: 'Connection closed unexpectedly',
  hostUnreachable: 'Host unreachable',
  networkUnreachable: 'Network unreachable',
  dnsNotFound: 'DNS lookup failed: no such host',
  dnsFailed: 'DNS lookup failed',
  certificateExpired: 'TLS certificate expired or not yet valid',
  certificateHostname: 'TLS certificate does not match the hostname',
  certificateUntrusted: 'TLS certificate is not trusted',
  certificateInvalid: 'TLS certificate is invalid',
  tlsHandshake: 'TLS handshake failed',
  malformed: 'Malformed HTTP response',
  cancelled: 'Check cancelled',
  invalidRequest: 'Invalid request',
  requestFailed: 'Request failed',
} as const

/** The reason for an unexpected status code, e.g. "HTTP 502 Bad Gateway" or "HTTP 599". */
export function statusReason(code: number): string {
  const text = HTTP_STATUS_TEXT[code]
  return text ? `HTTP ${code} ${text}` : `HTTP ${code}`
}

/** "Timed out after 2.5s": the elapsed time rounded like the Go backend does. */
export function timeoutReason(elapsedMs: number): string {
  return `Timed out after ${formatGoDuration(roundDurationMs(elapsedMs))}`
}

/** Rounds to whole seconds, or to 100 ms under 10 s. */
export function roundDurationMs(ms: number): number {
  const step = ms >= 10_000 ? 1000 : 100
  return Math.round(ms / step) * step
}

// Node and undici error codes, by reason. Checked in this order, like the Go backend's switch.
const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])
const CERTIFICATE_EXPIRED = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID'])
const CERTIFICATE_HOSTNAME = new Set(['ERR_TLS_CERT_ALTNAME_INVALID', 'HOSTNAME_MISMATCH'])
const CERTIFICATE_UNTRUSTED = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
])
/** The other OpenSSL certificate verification errors. */
const CERTIFICATE_INVALID = new Set([
  'UNABLE_TO_GET_CRL',
  'UNABLE_TO_DECRYPT_CERT_SIGNATURE',
  'UNABLE_TO_DECRYPT_CRL_SIGNATURE',
  'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY',
  'CERT_SIGNATURE_FAILURE',
  'CRL_SIGNATURE_FAILURE',
  'CRL_NOT_YET_VALID',
  'CRL_HAS_EXPIRED',
  'ERROR_IN_CERT_NOT_BEFORE_FIELD',
  'ERROR_IN_CERT_NOT_AFTER_FIELD',
  'ERROR_IN_CRL_LAST_UPDATE_FIELD',
  'ERROR_IN_CRL_NEXT_UPDATE_FIELD',
  'CERT_CHAIN_TOO_LONG',
  'CERT_REVOKED',
  'INVALID_CA',
  'PATH_LENGTH_EXCEEDED',
  'INVALID_PURPOSE',
  'CERT_REJECTED',
])

/**
 * Maps a request error to a fixed reason by its error codes (in the error, its causes and, for an
 * AggregateError from trying several addresses, its errors). It never looks at the message.
 * `elapsedMs` goes into the reason of a timeout.
 */
export function failureReason(error: unknown, elapsedMs: number): string {
  const codes = errorCodes(error)
  const has = (match: (code: string) => boolean) => codes.some(match)
  const isTimeout =
    has((code) => TIMEOUT_CODES.has(code)) || errorNames(error).includes('TimeoutError')

  switch (true) {
    case isTimeout:
      return timeoutReason(elapsedMs)
    case errorNames(error).includes('AbortError') || has((code) => code === 'ABORT_ERR'):
      return FailureReason.cancelled
    case has((code) => code === 'ENOTFOUND'):
      return FailureReason.dnsNotFound
    case has((code) => code.startsWith('EAI_')) || isDnsLookupError(error):
      return FailureReason.dnsFailed
    case has((code) => code === 'ECONNREFUSED'):
      return FailureReason.connectionRefused
    case has((code) => code === 'ECONNRESET'):
      return FailureReason.connectionReset
    case has((code) => code === 'EHOSTUNREACH'):
      return FailureReason.hostUnreachable
    case has((code) => code === 'ENETUNREACH'):
      return FailureReason.networkUnreachable
    case has((code) => CERTIFICATE_EXPIRED.has(code)):
      return FailureReason.certificateExpired
    case has((code) => CERTIFICATE_HOSTNAME.has(code)):
      return FailureReason.certificateHostname
    case has((code) => CERTIFICATE_UNTRUSTED.has(code)):
      return FailureReason.certificateUntrusted
    case has((code) => CERTIFICATE_INVALID.has(code)):
      return FailureReason.certificateInvalid
    case has((code) => code.startsWith('ERR_SSL_') || code === 'EPROTO'):
      return FailureReason.tlsHandshake
    case has((code) => code === 'UND_ERR_SOCKET' || code === 'UND_ERR_CLOSED' || code === 'EPIPE'):
      return FailureReason.connectionClosed
    case has((code) => code.startsWith('HPE_')):
      return FailureReason.malformed
    case has((code) => code === 'UND_ERR_INVALID_ARG' || code === 'ERR_INVALID_URL'):
      return FailureReason.invalidRequest
    default:
      return FailureReason.requestFailed
  }
}

/** Whether a DNS lookup (getaddrinfo, which the HTTP client uses) failed. */
function isDnsLookupError(error: unknown): boolean {
  return errorChain(error).some(
    (current) => (current as { syscall?: unknown }).syscall === 'getaddrinfo',
  )
}

/** Every error in the chain: the error, its causes and the errors of an AggregateError. */
function errorChain(error: unknown): object[] {
  const chain: object[] = []
  const visit = (current: unknown) => {
    if (typeof current !== 'object' || current === null || chain.includes(current)) {
      return
    }
    chain.push(current)
    if (current instanceof AggregateError) {
      current.errors.forEach(visit)
    }
    visit((current as { cause?: unknown }).cause)
  }
  visit(error)
  return chain
}

function errorCodes(error: unknown): string[] {
  return errorChain(error).flatMap((current) => {
    const { code } = current as { code?: unknown }
    return typeof code === 'string' ? [code] : []
  })
}

function errorNames(error: unknown): string[] {
  return errorChain(error).flatMap((current) => {
    const { name } = current as { name?: unknown }
    return typeof name === 'string' ? [name] : []
  })
}
