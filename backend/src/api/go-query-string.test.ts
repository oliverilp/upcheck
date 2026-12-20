import { describe, expect, it } from 'vitest'

import { parseGoQuery } from './go-query-string.ts'

describe('parseGoQuery', () => {
  it.each([
    ['ep=a&range=24h', { ep: 'a', range: '24h' }],
    ['ep=a&ep=b', { ep: 'a' }], // the first value wins
    ['ep', { ep: '' }],
    ['ep=', { ep: '' }],
    ['=x', { '': 'x' }],
    ['a+b=c+d', { 'a b': 'c d' }],
    ['ep=%3Cscript%3E', { ep: '<script>' }],
    ['days=%zz&x=1', { x: '1' }], // a malformed escape drops the pair
    ['days=2;x=1&y=2', { y: '2' }], // so does a semicolon
    ['&&ep=a&', { ep: 'a' }],
    ['ep=%C3%A9', { ep: 'é' }],
    ['__proto__=x', { ['__proto__']: 'x' }],
  ])('parses %s', (query, want) => {
    const params = parseGoQuery(query)
    expect(params).toEqual(want)
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype)
  })
})
