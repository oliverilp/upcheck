import { useState } from 'react'

import { FloatingTip } from '@/components/common/floating-tip'
import { formatAbsolute, formatRelative } from '@/lib/format'
import { useNow } from '@/lib/time'
import { useHoverTip } from '@/lib/use-hover-tip'
import { cn } from '@/lib/utils'

interface RelativeTimeProps {
  date: string
  className?: string
}

/** "3 min ago", with the absolute local time (and time zone) on hover, focus or tap. */
export function RelativeTime({ date, className }: RelativeTimeProps) {
  const now = useNow()
  const absolute = formatAbsolute(date)
  const [element, setElement] = useState<HTMLTimeElement | null>(null)
  const { open, triggerProps, tipProps } = useHoverTip()
  return (
    <>
      <time
        ref={setElement}
        dateTime={date}
        // Focusable, so keyboard users can open the tooltip too (WCAG 1.4.13).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        {...triggerProps}
        className={cn(
          'cursor-help rounded-sm underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
          className,
        )}
      >
        {formatRelative(date, now)}
        <span className="sr-only"> ({absolute})</span>
      </time>
      <FloatingTip anchor={element} open={open} {...tipProps}>
        {absolute}
      </FloatingTip>
    </>
  )
}
