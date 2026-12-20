import { describe, expect, it, vi } from 'vitest'

import { handlePreloadError, PRELOAD_RELOAD_KEY } from '@/lib/preload-recovery'

const preloadError = () => new Event('vite:preloadError', { cancelable: true })

describe('handlePreloadError', () => {
  it('reloads once and swallows the error', () => {
    const reload = vi.fn()
    const event = preloadError()
    handlePreloadError(event, { now: 1_000_000, reload })
    expect(reload).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
    expect(sessionStorage.getItem(PRELOAD_RELOAD_KEY)).toBe('1000000')
  })

  it('lets a second failure within a minute through instead of looping', () => {
    const reload = vi.fn()
    handlePreloadError(preloadError(), { now: 1_000_000, reload })
    const again = preloadError()
    handlePreloadError(again, { now: 1_030_000, reload })
    expect(reload).toHaveBeenCalledOnce()
    expect(again.defaultPrevented).toBe(false)
  })

  it('reloads again after a minute (a later deploy)', () => {
    const reload = vi.fn()
    handlePreloadError(preloadError(), { now: 1_000_000, reload })
    handlePreloadError(preloadError(), { now: 1_061_000, reload })
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('still reloads when sessionStorage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const reload = vi.fn()
    handlePreloadError(preloadError(), { now: 1_000_000, reload })
    expect(reload).toHaveBeenCalledOnce()
  })
})
