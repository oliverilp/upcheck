import { request } from 'undici'

import { errorMessage } from '../common/errors.ts'
import { NotifyError } from './notify.error.ts'

const ERROR_SNIPPET_BYTES = 300

/**
 * POSTs JSON and fails on any non-2xx status. The error carries the status and the start of the
 * response body, with every secret replaced by "[redacted]", never the URL.
 */
export async function postJson(
  url: string,
  body: unknown,
  secrets: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  if (!URL.canParse(url)) {
    throw new NotifyError('invalid notifier URL')
  }
  let response: Awaited<ReturnType<typeof request>>
  try {
    response = await request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    const timedOut =
      signal?.aborted === true && (signal.reason as Error | undefined)?.name === 'TimeoutError'
    throw new NotifyError(redact(`send: ${errorMessage(error)}`, secrets), timedOut)
  }
  if (response.statusCode >= 200 && response.statusCode < 300) {
    await response.body.dump()
    return
  }
  const snippet = await readSnippet(response.body)
  throw new NotifyError(redact(`HTTP ${response.statusCode}: ${snippet}`, secrets))
}

async function readSnippet(body: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    chunks.push(chunk)
    size += chunk.length
    if (size >= ERROR_SNIPPET_BYTES) {
      break
    }
  }
  return Buffer.concat(chunks).subarray(0, ERROR_SNIPPET_BYTES).toString('utf8').trim()
}

/** Replaces every secret in the text. */
export function redact(text: string, secrets: readonly string[]): string {
  return secrets
    .filter(Boolean)
    .reduce((redacted, secret) => redacted.replaceAll(secret, '[redacted]'), text)
}
