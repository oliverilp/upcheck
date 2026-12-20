import { describe, expect, it } from 'vitest'

import { createMemoryStore } from '../store/index.ts'
import { createRecordingLogger } from '../testing/index.ts'

import { cachedEndpointIds, createApi, ENDPOINT_IDS_TTL_MS } from './index.ts'

function countingStore(results: (string[] | Error)[]) {
  let reads = 0
  return {
    store: {
      endpointIds: () => {
        reads++
        const next = results.shift() ?? new Error('no more results')
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
      },
    },
    reads: () => reads,
  }
}

describe('cachedEndpointIds', () => {
  it('reads the store at most once per TTL', async () => {
    let now = 0
    const { store, reads } = countingStore([['a'], ['a', 'b']])
    const ids = cachedEndpointIds({ store, clock: () => new Date(now) })

    expect(await ids()).toEqual(['a'])
    now += ENDPOINT_IDS_TTL_MS - 1
    expect(await ids()).toEqual(['a'])
    expect(reads()).toBe(1)

    now += 1
    expect(await ids()).toEqual(['a', 'b'])
    expect(reads()).toBe(2)
  })

  it("doesn't cache a failed read", async () => {
    const { store, reads } = countingStore([new Error('throttled'), ['a']])
    const ids = cachedEndpointIds({ store, clock: () => new Date(0) })
    await expect(ids()).rejects.toThrow('throttled')
    expect(await ids()).toEqual(['a'])
    expect(reads()).toBe(2)
  })
})

describe('the API without a config', () => {
  it('knows the endpoints the checker saved a state for', async () => {
    const store = createMemoryStore()
    const app = createApi({
      endpointIds: cachedEndpointIds({ store, clock: () => new Date(0), ttlMs: 0 }),
      store,
      clock: () => new Date(Date.UTC(2026, 11, 20)),
      logger: createRecordingLogger(),
    })
    const status = async (path: string) => (await app.request(path)).status

    expect(await status('/api/history?ep=web&range=24h')).toBe(404)
    await store.saveState({
      endpointId: 'web',
      status: 'up',
      since: 0,
      lastOk: true,
      streak: 1,
      streakSince: 0,
      lastCheckedAt: 0,
      lastLatencyMs: 10,
      lastReason: '',
    })
    expect(await status('/api/history?ep=web&range=24h')).toBe(200)
    expect(await status('/api/incidents?ep=web')).toBe(200)
  })
})
