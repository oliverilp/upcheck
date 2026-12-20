import { describe, expect, it } from 'vitest'

import { setScenario } from '@/mocks/scenarios'

async function get(path: string) {
  const response = await fetch(new URL(path, window.location.origin))
  const text = await response.text()
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {
    // keep text
  }
  return { status: response.status, body, cacheControl: response.headers.get('cache-control') }
}

describe('mock handlers enforce the contract', () => {
  it('serve status.json with max-age=30', async () => {
    const res = await get('/status.json')
    expect(res.status).toBe(200)
    expect(res.cacheControl).toBe('public, max-age=30')
  })

  it('return 404 in the error shape for an unknown endpoint id', async () => {
    const res = await get('/api/history?ep=nope&range=24h')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({
      error: { code: 'endpoint_not_found', message: 'unknown endpoint "nope"' },
    })
  })

  it.each([
    '/api/history?range=24h',
    '/api/history?ep=immich&range=2d',
    '/api/daily?days=91',
    '/api/daily?days=abc',
    '/api/incidents?limit=0',
    '/api/incidents?limit=101',
    '/api/daily?days=2&days=3',
    '/api/history?ep=immich&range=24h&range=7d',
  ])('return 400 for invalid parameters: %s', async (path) => {
    const res = await get(path)
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: { code: 'invalid_parameter' } })
  })

  it('return the right Cache-Control per endpoint', async () => {
    expect((await get('/api/history?ep=immich&range=7d')).cacheControl).toBe('public, s-maxage=60')
    expect((await get('/api/daily?days=90')).cacheControl).toBe('public, s-maxage=3600')
    expect((await get('/api/incidents?limit=5')).cacheControl).toBe('public, s-maxage=60')
  })

  it('filter incidents by endpoint and respect the limit', async () => {
    const res = await get('/api/incidents?limit=1&ep=jellyfin')
    expect(res.body).toMatchObject({ incidents: [{ endpointId: 'jellyfin', endedAt: null }] })
    expect((await get('/api/incidents?ep=nope')).status).toBe(404)
  })

  it('simulate scenarios', async () => {
    setScenario('status-missing')
    expect((await get('/status.json')).status).toBe(404)
    setScenario('api-down')
    expect((await get('/api/daily')).status).toBe(502)
    setScenario('empty')
    expect((await get('/status.json')).body).toMatchObject({ endpoints: [] })
    expect((await get('/api/history?ep=immich&range=24h')).status).toBe(404)
  })
})
