import { describe, expect, it } from 'vitest'

import { toGoJson } from './json.ts'

describe('toGoJson', () => {
  it('escapes HTML characters like Go', () => {
    expect(toGoJson({ name: 'Q&A <b>', n: 1, line: '\u2028' })).toBe(
      '{"name":"Q\\u0026A \\u003cb\\u003e","n":1,"line":"\\u2028"}',
    )
    expect(JSON.parse(toGoJson({ name: 'Q&A <b>' }))).toEqual({ name: 'Q&A <b>' })
  })
})
