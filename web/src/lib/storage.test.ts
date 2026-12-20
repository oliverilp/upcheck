import { describe, expect, it, vi } from 'vitest'

import {
  readStorage,
  readStringList,
  removeStorage,
  writeStorage,
  writeStringList,
} from '@/lib/storage'

describe('storage', () => {
  it('reads and writes strings', () => {
    writeStorage('k', 'v')
    expect(readStorage('k')).toBe('v')
    removeStorage('k')
    expect(readStorage('k')).toBeNull()
  })

  it('uses sessionStorage when asked', () => {
    writeStorage('k', 'session', 'sessionStorage')
    expect(readStorage('k', 'sessionStorage')).toBe('session')
    expect(readStorage('k')).toBeNull()
  })

  it('survives a storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(() => {
      writeStorage('k', 'v')
    }).not.toThrow()
    expect(readStorage('k')).toBeNull()
    expect(() => {
      removeStorage('k')
    }).not.toThrow()
    expect(readStringList('k')).toEqual([])
  })

  it('round-trips string lists and rejects junk', () => {
    writeStringList('list', ['a', 'b'])
    expect(readStringList('list')).toEqual(['a', 'b'])
    writeStorage('list', '{"not":"a list"}')
    expect(readStringList('list')).toEqual([])
    writeStorage('list', '[1,"x",null]')
    expect(readStringList('list')).toEqual(['x'])
    writeStorage('list', 'not json')
    expect(readStringList('list')).toEqual([])
  })
})
