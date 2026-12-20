import { http, HttpResponse } from 'msw/http'
import { describe, expect, it } from 'vitest'
import * as z from 'zod/mini'

import { ApiError, getJson } from '@/api/client'
import { server } from '@/mocks/node'

const schema = z.object({ ok: z.boolean() })

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ApiError) return error
    throw error
  }
  throw new Error('expected the request to fail')
}

describe('getJson', () => {
  it('returns parsed data and sends query params', async () => {
    let seen = ''
    server.use(
      http.get('/api/thing', ({ request }) => {
        seen = new URL(request.url).search
        return HttpResponse.json({ ok: true, extra: 'ignored' })
      }),
    )
    await expect(
      getJson('/api/thing', schema, { params: { a: 1, b: undefined } }),
    ).resolves.toEqual({ ok: true })
    expect(seen).toBe('?a=1')
  })

  it('turns a contract error body into an ApiError with its code', async () => {
    server.use(
      http.get('/api/thing', () =>
        HttpResponse.json(
          { error: { code: 'invalid_parameter', message: 'range is wrong' } },
          { status: 400 },
        ),
      ),
    )
    const error = await failure(getJson('/api/thing', schema))
    expect(error).toMatchObject({
      status: 400,
      code: 'invalid_parameter',
      message: 'range is wrong',
    })
  })

  it('reports a non-JSON error page as http_error', async () => {
    server.use(
      http.get('/api/thing', () => new HttpResponse('<html>Bad Gateway</html>', { status: 502 })),
    )
    const error = await failure(getJson('/api/thing', schema))
    expect(error).toMatchObject({ status: 502, code: 'http_error' })
  })

  it('reports a schema mismatch as invalid_response', async () => {
    server.use(http.get('/api/thing', () => HttpResponse.json({ ok: 'yes' })))
    const error = await failure(getJson('/api/thing', schema))
    expect(error).toMatchObject({ status: 200, code: 'invalid_response' })
  })

  it('reports a failed request as network with status 0', async () => {
    server.use(http.get('/api/thing', () => HttpResponse.error()))
    const error = await failure(getJson('/api/thing', schema))
    expect(error).toMatchObject({ status: 0, code: 'network' })
  })
})
