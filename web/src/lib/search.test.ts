import { describe, expect, it } from 'vitest'

import { endpointSearchSchema, overviewSearchSchema } from '@/lib/search'

describe('endpoint search', () => {
  it.each([
    [{}, '24h'],
    [{ range: '7d' }, '7d'],
    [{ range: 'foo' }, '24h'],
    [{ range: 7 }, '24h'],
    [{ range: '1y' }, '1y'],
  ])('%j → range %s', (input, range) => {
    expect(endpointSearchSchema.parse(input)).toEqual({ range })
  })
})

describe('overview search', () => {
  it('fills defaults', () => {
    expect(overviewSearchSchema.parse({})).toEqual({ filter: 'all', sort: 'name' })
  })
  it('keeps valid values and replaces invalid ones', () => {
    expect(overviewSearchSchema.parse({ filter: 'down', sort: 'status' })).toEqual({
      filter: 'down',
      sort: 'status',
    })
    expect(overviewSearchSchema.parse({ filter: 'x', sort: 1 })).toEqual({
      filter: 'all',
      sort: 'name',
    })
  })
  it('trims q and drops it when blank or invalid', () => {
    expect(overviewSearchSchema.parse({ q: '  check ' }).q).toBe('check')
    expect(overviewSearchSchema.parse({ q: '   ' }).q).toBeUndefined()
    expect(overviewSearchSchema.parse({ q: 42 }).q).toBeUndefined()
    expect(overviewSearchSchema.parse({ q: 'x'.repeat(200) }).q).toBeUndefined()
  })
})
