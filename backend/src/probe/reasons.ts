import { STATUS_CODES } from 'node:http'

import { formatDuration } from '../shared/index.ts'

// Failed checks get their reason from this fixed vocabulary (besides "HTTP <code> <text>" and
// "Timed out after <duration>"): reasons are public (/api/incidents), and error messages
// contain URLs and hostnames that must stay private. Errors are mapped by their `code` (or,
// for undici's HTTPParserError, which has none, by its class name), never by their message,
// and the message is never passed on.

export const REASONS = {
  keywordMissing: 'Expected keyword not found in response body',
  connRefused: 'Connection refused',
  connReset: 'Connection reset by peer',
  connClosed: 'Connection closed unexpectedly',
  hostUnreachable: 'Host unreachable',
  netUnreachable: 'Network unreachable',
  dnsNotFound: 'DNS lookup failed: no such host',
  dnsFailed: 'DNS lookup failed',
  certExpired: 'TLS certificate expired or not yet valid',
  certHostname: 'TLS certificate does not match the hostname',
  certUntrusted: 'TLS certificate is not trusted',
  certInvalid: 'TLS certificate is invalid',
  tlsHandshake: 'TLS handshake failed',
  tlsHandshakeTimeout: 'TLS handshake timeout',
  malformed: 'Malformed HTTP response',
  cancelled: 'Check cancelled',
  invalidRequest: 'Invalid request',
  requestFailed: 'Request failed',
} as const

const CERT_EXPIRED = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID'])
const CERT_UNTRUSTED = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
])
// The rest of OpenSSL's certificate verification errors, as Node reports them.
const CERT_INVALID = new Set([
  'CERT_CHAIN_TOO_LONG',
  'CERT_REJECTED',
  'CERT_REVOKED',
  'CERT_SIGNATURE_FAILURE',
  'CRL_HAS_EXPIRED',
  'CRL_NOT_YET_VALID',
  'CRL_SIGNATURE_FAILURE',
  'ERROR_IN_CERT_NOT_AFTER_FIELD',
  'ERROR_IN_CERT_NOT_BEFORE_FIELD',
  'ERROR_IN_CRL_LAST_UPDATE_FIELD',
  'ERROR_IN_CRL_NEXT_UPDATE_FIELD',
  'HOSTNAME_MISMATCH',
  'INVALID_CA',
  'INVALID_PURPOSE',
  'OUT_OF_MEM',
  'PATH_LENGTH_EXCEEDED',
  'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY',
  'UNABLE_TO_DECRYPT_CERT_SIGNATURE',
  'UNABLE_TO_DECRYPT_CRL_SIGNATURE',
  'UNABLE_TO_GET_CRL',
])
const TIMEOUTS = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ETIMEDOUT',
])
const CONN_CLOSED = new Set([
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
  'EPIPE',
  'ECONNABORTED',
])
const INVALID_REQUEST = new Set([
  'UND_ERR_INVALID_ARG',
  'ERR_INVALID_URL',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
])

/** Why the check was stopped from outside the request: our timeout or the caller's signal. */
export type Abort = 'timeout' | 'cancelled'

/**
 * Maps a request error to fixed text. `elapsedMs` is the time since the request started;
 * `abort` says whether the check's signal had fired. The error's message is never used.
 */
export function reasonForError(error: unknown, elapsedMs: number, abort?: Abort): string {
  if (abort === 'timeout') return timedOut(elapsedMs)
  if (abort === 'cancelled') return REASONS.cancelled
  const chain = errorChain(error)
  const codes = chain.flatMap((e) => ('code' in e && typeof e.code === 'string' ? [e.code] : []))
  const has = (code: string) => codes.includes(code)
  const any = (set: ReadonlySet<string>) => codes.some((code) => set.has(code))

  if (has('ERR_TLS_HANDSHAKE_TIMEOUT')) return REASONS.tlsHandshakeTimeout
  if (any(TIMEOUTS)) return timedOut(elapsedMs)
  if (has('ABORT_ERR') || has('UND_ERR_ABORTED') || has('UND_ERR_ABORT')) return REASONS.cancelled
  if (has('ENOTFOUND')) return REASONS.dnsNotFound
  if (codes.some((code) => code.startsWith('EAI_')) || has('ENODATA')) return REASONS.dnsFailed
  if (has('ECONNREFUSED')) return REASONS.connRefused
  if (has('ECONNRESET')) return REASONS.connReset
  if (has('EHOSTUNREACH') || has('EHOSTDOWN')) return REASONS.hostUnreachable
  if (has('ENETUNREACH') || has('ENETDOWN')) return REASONS.netUnreachable
  if (any(CERT_EXPIRED)) return REASONS.certExpired
  if (has('ERR_TLS_CERT_ALTNAME_INVALID')) return REASONS.certHostname
  if (any(CERT_UNTRUSTED)) return REASONS.certUntrusted
  if (any(CERT_INVALID)) return REASONS.certInvalid
  if (has('EPROTO') || codes.some((code) => code.startsWith('ERR_SSL_')))
    return REASONS.tlsHandshake
  if (any(CONN_CLOSED)) return REASONS.connClosed
  if (
    codes.some((code) => code.startsWith('HPE_')) ||
    chain.some((e) => 'name' in e && e.name === 'HTTPParserError')
  )
    return REASONS.malformed
  if (any(INVALID_REQUEST)) return REASONS.invalidRequest
  return REASONS.requestFailed
}

/** "Timed out after 2.5s": how long the check ran. */
export function timedOut(elapsedMs: number): string {
  return `Timed out after ${formatDuration(elapsedMs)}`
}

/** "HTTP 502 Bad Gateway", or "HTTP 599" for a code without a standard text. */
export function statusReason(code: number): string {
  const text = STATUS_CODES[code]
  return text === undefined ? `HTTP ${code}` : `HTTP ${code} ${text}`
}

/** The error and everything it wraps (causes and AggregateError members). */
function errorChain(error: unknown, seen = new Set<unknown>()): object[] {
  if (typeof error !== 'object' || error === null || seen.has(error)) return []
  seen.add(error)
  const cause = 'cause' in error ? errorChain(error.cause, seen) : []
  const members =
    error instanceof AggregateError ? error.errors.flatMap((e: unknown) => errorChain(e, seen)) : []
  return [error, ...cause, ...members]
}
