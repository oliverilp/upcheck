import type { FastifyReply } from 'fastify'

import { encodeJson } from '../common/json.ts'

/**
 * Cache-Control of the responses. CloudFront honours s-maxage; browsers don't cache. Errors are
 * never cached.
 */
export const CacheControl = {
  history: 'public, s-maxage=60',
  daily: 'public, s-maxage=3600',
  incidents: 'public, s-maxage=60',
  error: 'no-store',
} as const

/**
 * Sets the headers every API response has, like the Go backend: exactly "application/json" and
 * nosniff, and returns the body to send. It is encoded by encodeJson, which escapes HTML
 * characters like Go's encoder, and sent as a Buffer: Fastify would add "; charset=utf-8" to the
 * content type of a string.
 */
export function jsonBody(reply: FastifyReply, body: unknown): Buffer {
  reply.header('content-type', 'application/json').header('x-content-type-options', 'nosniff')
  return Buffer.from(encodeJson(body))
}

/** Sends a JSON response; Fastify adds Content-Length and leaves out the body for HEAD. */
export function sendJson(
  reply: FastifyReply,
  status: number,
  cacheControl: string,
  body: unknown,
): void {
  void reply.status(status).header('cache-control', cacheControl).send(jsonBody(reply, body))
}
