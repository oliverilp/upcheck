import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { beforeEach, describe, expect, it } from 'vitest'

import type { DailyUptime } from '@upcheck/contract'
import { UptimeBars } from '@/features/overview/uptime-bars'
import { dayLabel, summarizeDays } from '@/features/overview/uptime-days'
import { formatUtcDay } from '@/lib/format'
import { server } from '@/mocks/node'
import { renderApp } from '@/test/render'
import { freezeTime } from '@/test/time'

const days: DailyUptime[] = [
  { date: '2026-12-16', uptime: null },
  { date: '2026-12-17', uptime: 1 },
  { date: '2026-12-18', uptime: 0.9951 },
  { date: '2026-12-19', uptime: 1 },
  { date: '2026-12-20', uptime: 0.97083 },
]

function renderBars() {
  const user = userEvent.setup()
  render(<UptimeBars name="Jellyfin" days={days} />)
  return { user, slider: screen.getByRole('slider', { name: 'Jellyfin: daily uptime' }) }
}

const tooltip = () => document.querySelector('[data-slot=tooltip-content]')
// Day labels follow the runtime's locale, so build expectations with the same formatter.
const d = (day: string) => formatUtcDay(day)

describe('summarizeDays', () => {
  // Noon UTC: today (the 20th, at 97.08%) counts half a day.
  const NOW = Date.parse('2026-12-20T12:00:00Z')

  it('lists the days below 100%, newest first, and the days without data', () => {
    expect(summarizeDays(days, NOW)).toBe(
      `5-day uptime 99.44%; 2 days below 100%: ${d('2026-12-20')} 97.08%, ${d('2026-12-18')} 99.51%; 1 day without data.`,
    )
  })
  it('handles perfect and empty histories', () => {
    expect(summarizeDays([{ date: '2026-12-20', uptime: 1 }], NOW)).toBe(
      '1-day uptime 100%; every day with data at 100%.',
    )
    expect(summarizeDays([{ date: '2026-12-20', uptime: null }], NOW)).toBe(
      'No uptime data for the last 1 days.',
    )
  })
  it('labels a day', () => {
    expect(dayLabel({ date: '2026-12-20', uptime: null })).toBe(`${d('2026-12-20')}: no data`)
  })
})

describe('UptimeBars', () => {
  it('draws one bar per day, gray when there is no data', () => {
    renderBars()
    const bars = document.querySelectorAll('[data-index]')
    expect(bars).toHaveLength(5)
    expect(bars[0]?.className).toContain('bg-unknown')
    expect(bars[1]?.className).toContain('bg-up')
    expect(bars[4]?.className).toContain('bg-down')
  })

  it('is one tab stop that starts on today and moves with the arrow keys', async () => {
    const { user, slider } = renderBars()
    await user.tab()
    expect(slider).toHaveFocus()
    expect(slider).toHaveAttribute('aria-valuetext', `${d('2026-12-20')}: 97.08% uptime`)
    await waitFor(() => {
      expect(tooltip()).toHaveTextContent(`${d('2026-12-20')}97.08% uptime`)
    })

    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '3')
    expect(tooltip()).toHaveTextContent(`${d('2026-12-18')}99.51% uptime`)

    await user.keyboard('{Home}')
    expect(tooltip()).toHaveTextContent(`${d('2026-12-16')}No data`)
    await user.keyboard('{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '1')

    await user.keyboard('{End}')
    expect(slider).toHaveAttribute('aria-valuenow', '5')

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(tooltip()).toBeNull()
    })
  })

  it('shows the hovered or tapped day', async () => {
    const { slider } = renderBars()
    const bar = document.querySelector('[data-index="1"]')!
    fireEvent.pointerMove(bar, { pointerType: 'mouse' })
    await waitFor(() => {
      expect(tooltip()).toHaveTextContent(`${d('2026-12-17')}100% uptime`)
    })
    fireEvent.pointerLeave(slider, { pointerType: 'mouse' })
    await waitFor(() => {
      expect(tooltip()).toBeNull()
    })

    fireEvent.pointerDown(document.querySelector('[data-index="2"]')!, { pointerType: 'touch' })
    await waitFor(() => {
      expect(tooltip()).toHaveTextContent(d('2026-12-18'))
    })
  })
})

describe('bars on the overview', () => {
  beforeEach(() => {
    freezeTime()
  })

  it('show 90 days per endpoint, with a screen reader summary', async () => {
    renderApp('/')
    const slider = await screen.findByRole('slider', { name: 'Jellyfin: daily uptime' })
    expect(slider.querySelectorAll('[data-index]')).toHaveLength(90)
    expect(slider).toHaveAccessibleDescription(/^90-day uptime \d+\.\d+%; \d+ days below 100%/)
    expect(screen.getAllByRole('slider')).toHaveLength(6)
  })

  it('keep the cards when the daily history fails', async () => {
    server.use(http.get('/api/daily', () => new HttpResponse('down', { status: 500 })))
    renderApp('/')
    expect(await screen.findByText('90-day history is unavailable right now')).toBeInTheDocument()
    expect(screen.queryAllByRole('slider')).toHaveLength(0)
    expect(screen.getByRole('link', { name: 'Jellyfin' })).toBeInTheDocument()
    expect(screen.getByText('97.08%')).toBeInTheDocument()
  })
})
