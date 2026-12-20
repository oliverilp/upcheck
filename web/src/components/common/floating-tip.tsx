import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { placeTip } from '@/lib/floating'
import { cn } from '@/lib/utils'

interface FloatingTipProps {
  anchor: Element | null
  open: boolean
  children: ReactNode
  className?: string
  onPointerEnter?: () => void
  onPointerLeave?: () => void
}

// Placed with top/left, not a transform: the enter animation animates transform, and an
// animation overrides inline styles, so the tip would sit in the corner until it ends. The
// offset size ignores that animation's scale.
function position(tip: HTMLElement, anchor: Element) {
  const { top, left, arrowLeft, side } = placeTip(
    anchor.getBoundingClientRect(),
    { width: tip.offsetWidth, height: tip.offsetHeight },
    { width: document.documentElement.clientWidth, height: window.innerHeight },
  )
  tip.style.top = `${Math.round(top)}px`
  tip.style.left = `${Math.round(left)}px`
  tip.style.setProperty('--arrow-left', `${arrowLeft}px`)
  tip.dataset.side = side
}

/**
 * A small tooltip in a portal, fixed above its anchor (below when there's no room) and kept
 * inside the viewport. Its text repeats what the anchor already gives screen readers, so it is
 * hidden from them. A few lines instead of a popup library keep it out of the bundle budget.
 */
export function FloatingTip({ anchor, open, children, className, ...hover }: FloatingTipProps) {
  const ref = useRef<HTMLDivElement>(null)
  const visible = open && anchor !== null

  // Before paint, after every render: the content (and so the size) may have changed.
  useLayoutEffect(() => {
    if (visible && ref.current) position(ref.current, anchor)
  })

  useEffect(() => {
    if (!visible) return
    const update = () => {
      if (ref.current) position(ref.current, anchor)
    }
    window.addEventListener('scroll', update, { capture: true, passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, { capture: true })
      window.removeEventListener('resize', update)
    }
  }, [visible, anchor])

  if (!visible) return null
  return createPortal(
    <div
      ref={ref}
      data-slot="tooltip-content"
      aria-hidden="true"
      {...hover}
      className={cn(
        'fixed top-0 left-0 z-50 inline-flex w-max max-w-xs animate-in items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background fade-in-0 zoom-in-95',
        className,
      )}
    >
      {children}
      <span
        aria-hidden="true"
        className="absolute left-(--arrow-left) size-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-foreground in-data-[side=bottom]:-top-1 in-data-[side=top]:-bottom-1"
      />
    </div>,
    document.body,
  )
}
