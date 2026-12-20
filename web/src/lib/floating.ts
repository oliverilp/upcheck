const GAP = 8 // between the anchor and the tip
const MARGIN = 8 // kept clear at the viewport edges
const ARROW_INSET = 10 // the arrow never sits closer than this to the tip's corners

export interface TipPlacement {
  top: number
  left: number
  /** Arrow centre, from the tip's left edge. */
  arrowLeft: number
  side: 'top' | 'bottom'
}

interface Size {
  width: number
  height: number
}

/**
 * Centres the tip above the anchor, or below it when there's no room above, and keeps it
 * inside the viewport horizontally. The arrow keeps pointing at the anchor's centre.
 */
export function placeTip(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  tip: Size,
  viewport: Size,
): TipPlacement {
  const centre = anchor.left + anchor.width / 2
  const maxLeft = Math.max(MARGIN, viewport.width - tip.width - MARGIN)
  const left = Math.min(Math.max(centre - tip.width / 2, MARGIN), maxLeft)
  const above = anchor.top - GAP - tip.height
  const side = above >= MARGIN ? 'top' : 'bottom'
  const arrowLeft = Math.min(Math.max(centre - left, ARROW_INSET), tip.width - ARROW_INSET)
  return { top: side === 'top' ? above : anchor.bottom + GAP, left, arrowLeft, side }
}
