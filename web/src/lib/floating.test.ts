import { describe, expect, it } from 'vitest'

import { placeTip } from '@/lib/floating'

const viewport = { width: 400, height: 800 }
const tip = { width: 100, height: 30 }
const anchor = (left: number, top: number, width = 20, height = 16) => ({
  left,
  top,
  width,
  bottom: top + height,
})

describe('placeTip', () => {
  it('centres the tip above the anchor', () => {
    expect(placeTip(anchor(190, 300), tip, viewport)).toEqual({
      top: 300 - 8 - 30,
      left: 150,
      arrowLeft: 50,
      side: 'top',
    })
  })

  it('flips below when there is no room above', () => {
    const placed = placeTip(anchor(190, 20), tip, viewport)
    expect(placed.side).toBe('bottom')
    expect(placed.top).toBe(20 + 16 + 8)
  })

  it('stays inside the viewport and keeps the arrow on the anchor', () => {
    const left = placeTip(anchor(0, 300), tip, viewport)
    expect(left.left).toBe(8)
    expect(left.arrowLeft).toBe(10) // anchor centre is at 10, inside the arrow inset

    const right = placeTip(anchor(390, 300, 10), tip, viewport)
    expect(right.left).toBe(400 - 100 - 8)
    // The anchor's centre (395) is past the tip's right edge (392): the arrow stops at its inset.
    expect(right.arrowLeft).toBe(100 - 10)

    const nearRight = placeTip(anchor(360, 300), tip, viewport)
    expect(nearRight.arrowLeft).toBe(370 - 292)
  })
})
