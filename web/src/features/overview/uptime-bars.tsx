import { useId, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'

import type { DailyUptime } from '@upcheck/contract'
import { FloatingTip } from '@/components/common/floating-tip'
import { dayLabel, summarizeDays } from '@/features/overview/uptime-days'
import { formatUptime, formatUtcDay } from '@/lib/format'
import { useNow } from '@/lib/time'
import { cn } from '@/lib/utils'

// How many days fit: 90 bars from 27rem of bar-row width, 60 from 21rem, 30 below that (a
// 375 px phone). Pure CSS container queries, so there's no layout shift and no measuring.
function visibilityFor(daysFromEnd: number): string {
  if (daysFromEnd < 30) return 'block'
  if (daysFromEnd < 60) return 'hidden @min-[21rem]:block'
  return 'hidden @min-[27rem]:block'
}

/**
 * Height and colour both encode a bad day, so it reads without colour too. A day without data
 * is a solid gray bar: clearly lighter than a full green bar in light mode, darker in dark.
 */
function barStyle(uptime: number | null): string {
  if (uptime === null) return 'h-full bg-unknown/70'
  if (uptime >= 1) return 'h-full bg-up'
  if (uptime >= 0.99) return 'h-3/4 bg-warn'
  return 'h-1/2 bg-down'
}

interface Active {
  index: number
  element: Element
  via: 'pointer' | 'touch' | 'keyboard'
}

const barSelector = (index: number) => `[data-index="${index}"]`

function visibleIndices(row: HTMLElement): number[] {
  return [...row.querySelectorAll<HTMLElement>('[data-index]')]
    .filter((bar) => getComputedStyle(bar).display !== 'none')
    .map((bar) => Number(bar.dataset.index))
}

interface UptimeBarsProps {
  /** Endpoint name, for the accessible label. */
  name: string
  /** Oldest first; the last entry is today (UTC). */
  days: readonly DailyUptime[]
  className?: string
}

/**
 * Daily uptime bars with one shared tooltip anchored to the active bar. Hover, tap and focus
 * all work; the row is one tab stop and ←/→/Home/End move between the visible days.
 */
export function UptimeBars({ name, days, className }: UptimeBarsProps) {
  const [active, setActive] = useState<Active | null>(null)
  const summaryId = useId()
  const activeDay = active ? days[active.index] : undefined
  // Exposed as a slider over the days: arrow keys, Home and End move, and screen readers
  // announce each day through aria-valuetext.
  const current = active?.index ?? days.length - 1
  const currentDay = days[current]

  function activate(row: HTMLElement, index: number | undefined, via: Active['via']) {
    if (index === undefined) return
    const element = row.querySelector(barSelector(index))
    if (element) setActive({ index, element, via })
  }

  function barIndexAt(target: EventTarget): number | undefined {
    const bar = (target as Element).closest<HTMLElement>('[data-index]')
    return bar ? Number(bar.dataset.index) : undefined
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const row = event.currentTarget
    const visible = visibleIndices(row)
    if (visible.length === 0) return
    const position = active ? visible.indexOf(active.index) : visible.length
    let next: number | undefined
    switch (event.key) {
      case 'ArrowLeft':
        next = visible[Math.max(0, position - 1)]
        break
      case 'ArrowRight':
        next = visible[Math.min(visible.length - 1, position + 1)]
        break
      case 'Home':
        next = visible[0]
        break
      case 'End':
        next = visible.at(-1)
        break
      case 'Escape':
        setActive(null)
        return
      default:
        return
    }
    event.preventDefault()
    activate(row, next, 'keyboard')
  }

  function onFocus(event: FocusEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !active) {
      activate(event.currentTarget, visibleIndices(event.currentTarget).at(-1), 'keyboard')
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') return
    const index = barIndexAt(event.target)
    if (index !== undefined && index !== active?.index)
      activate(event.currentTarget, index, 'pointer')
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch') return
    activate(event.currentTarget, barIndexAt(event.target), 'touch')
  }

  function onPointerLeave(event: PointerEvent<HTMLDivElement>) {
    // A tapped day stays open until focus moves elsewhere.
    if (event.pointerType !== 'touch' && active?.via === 'pointer') setActive(null)
  }

  return (
    <div className={cn('@container relative z-10', className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${name}: daily uptime`}
        aria-describedby={summaryId}
        aria-orientation="horizontal"
        aria-valuemin={1}
        aria-valuemax={days.length}
        aria-valuenow={current + 1}
        aria-valuetext={currentDay ? dayLabel(currentDay) : 'No data'}
        className="flex h-7 items-end gap-px rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={() => {
          setActive(null)
        }}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerLeave={onPointerLeave}
      >
        {days.map((day, index) => (
          <div
            key={day.date}
            data-index={index}
            data-active={active?.index === index || undefined}
            aria-hidden="true"
            className={cn(
              'min-w-0 flex-1 rounded-[1px] data-active:outline data-active:outline-offset-1 data-active:outline-foreground',
              visibilityFor(days.length - 1 - index),
              barStyle(day.uptime),
            )}
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        className="mt-1 flex justify-between text-[0.7rem] text-muted-foreground"
      >
        <span>
          <span className="@min-[21rem]:hidden">{Math.min(30, days.length)} days ago</span>
          <span className="hidden @min-[21rem]:inline @min-[27rem]:hidden">
            {Math.min(60, days.length)} days ago
          </span>
          <span className="hidden @min-[27rem]:inline">{days.length} days ago</span>
        </span>
        <span>Today</span>
      </div>
      <DaysSummary id={summaryId} days={days} />
      <FloatingTip
        anchor={active?.element ?? null}
        open={activeDay !== undefined}
        className="flex-col items-start gap-0"
      >
        {activeDay ? (
          <>
            <span className="font-medium">{formatUtcDay(activeDay.date)}</span>
            <span>
              {activeDay.uptime === null ? 'No data' : `${formatUptime(activeDay.uptime)} uptime`}
            </span>
          </>
        ) : null}
      </FloatingTip>
    </div>
  )
}

/** Its own component, so the shared clock re-renders only this line, not the 90 bars. */
function DaysSummary({ id, days }: { id: string; days: readonly DailyUptime[] }) {
  const now = useNow()
  return (
    <p id={id} className="sr-only">
      {summarizeDays(days, now)}
    </p>
  )
}
