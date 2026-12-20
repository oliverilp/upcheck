import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RelativeTime } from '@/components/common/relative-time'
import { formatAbsolute } from '@/lib/format'
import { FIXED_NOW, freezeTime } from '@/test/time'

const tip = () => document.querySelector('[data-slot=tooltip-content]')
const date = new Date(FIXED_NOW.getTime() - 5 * 60_000).toISOString()

describe('RelativeTime', () => {
  beforeEach(() => {
    freezeTime()
  })

  it('shows the relative time, with the absolute time for screen readers', () => {
    render(<RelativeTime date={date} />)
    const time = screen.getByText('5 min ago')
    expect(time.closest('time')).toHaveAttribute('dateTime', date)
    expect(time.closest('time')).toHaveTextContent(`(${formatAbsolute(date)})`)
    expect(tip()).toBeNull()
  })

  it('opens on focus and closes on Escape and blur', () => {
    render(<RelativeTime date={date} />)
    const time = screen.getByText('5 min ago').closest('time')!
    act(() => {
      time.focus()
    })
    expect(tip()).toHaveTextContent(formatAbsolute(date))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(tip()).toBeNull()
    act(() => {
      time.focus()
      time.blur()
    })
    expect(tip()).toBeNull()
  })

  it('opens on hover after a short delay and stays open over the tip', () => {
    vi.useFakeTimers({ now: FIXED_NOW })
    render(<RelativeTime date={date} />)
    const time = screen.getByText('5 min ago').closest('time')!
    fireEvent.pointerEnter(time, { pointerType: 'mouse' })
    expect(tip()).toBeNull()
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(tip()).not.toBeNull()

    fireEvent.pointerLeave(time)
    fireEvent.pointerEnter(tip()!)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(tip()).not.toBeNull()

    fireEvent.pointerLeave(tip()!)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(tip()).toBeNull()
  })
})
