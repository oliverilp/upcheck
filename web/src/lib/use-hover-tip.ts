import { useEffect, useRef, useState, type PointerEvent } from 'react'

const OPEN_DELAY_MS = 150
const CLOSE_DELAY_MS = 100

/**
 * Open/close logic for a tooltip that meets WCAG 1.4.13: it opens on hover (after a short
 * delay) and on focus, so a tap on a touch screen shows it too; it stays open while the
 * pointer moves onto it; and Escape dismisses it.
 */
export function useHoverTip() {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  const later = (next: boolean, delay: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setOpen(next)
    }, delay)
  }
  const now = (next: boolean) => {
    window.clearTimeout(timer.current)
    setOpen(next)
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return {
    open,
    triggerProps: {
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') later(true, OPEN_DELAY_MS)
      },
      onPointerLeave: () => {
        later(false, CLOSE_DELAY_MS)
      },
      onFocus: () => {
        now(true)
      },
      onBlur: () => {
        now(false)
      },
    },
    tipProps: {
      onPointerEnter: () => {
        window.clearTimeout(timer.current)
      },
      onPointerLeave: () => {
        later(false, CLOSE_DELAY_MS)
      },
    },
  }
}
