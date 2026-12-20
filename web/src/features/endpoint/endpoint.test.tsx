import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw/http'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/mocks/node'
import { setScenario } from '@/mocks/scenarios'
import { renderApp } from '@/test/render'
import { freezeTime } from '@/test/time'

// Recharts can't measure anything in jsdom. The charts' numbers are checked through the text
// summaries and the data table instead; the charts themselves in the browser.
vi.mock('@/features/endpoint/charts', () => ({
  LatencyChart: () => <div data-testid="latency-chart" />,
  UptimeChart: () => <div data-testid="uptime-chart" />,
}))

const historySection = () => screen.getByRole('region', { name: 'History' })

describe('endpoint page', () => {
  beforeEach(() => {
    freezeTime()
  })

  it('shows the header, tiles, charts, uptime periods and events', async () => {
    renderApp('/endpoints/jellyfin')
    expect(await screen.findByRole('heading', { level: 1, name: 'Jellyfin' })).toBeInTheDocument()
    expect(screen.getByText('Media')).toBeInTheDocument()

    // Tiles: status from status.json, latency from the selected range
    expect(screen.getByText('Status').nextElementSibling).toHaveTextContent('Down')
    expect(screen.getByText('Average latency').nextElementSibling).toHaveTextContent(/^\d+ ms$/)
    expect(screen.getAllByText('last 24 hours')).toHaveLength(2)

    // Charts and their text summaries
    const history = within(historySection())
    expect(
      await history.findByText(/^Average \d+ ms over the last 24 hours, from \d+ ms to \d+ ms\.$/),
    ).toBeInTheDocument()
    expect(history.getByText(/^\d+(\.\d+)?% uptime over the last 24 hours\.$/)).toBeInTheDocument()
    expect(await screen.findByTestId('latency-chart')).toBeInTheDocument()
    expect(screen.getByTestId('uptime-chart')).toBeInTheDocument()
    expect(history.getByRole('link', { name: '24h' })).toHaveAttribute('aria-current', 'page')

    // Uptime periods
    const uptime = within(screen.getByRole('region', { name: 'Uptime' }))
    expect(uptime.getByText('Last 24 hours').nextElementSibling).toHaveTextContent('97.08%')
    for (const label of ['Last 7 days', 'Last 30 days', 'Last 90 days']) {
      await waitFor(() => {
        expect(uptime.getByText(label).nextElementSibling).toHaveTextContent(/^\d+(\.\d+)?%$/)
      })
    }

    // Events: the ongoing outage first
    const events = within(screen.getByRole('region', { name: 'Events' }))
    const items = await events.findAllByRole('listitem')
    expect(items[0]).toHaveTextContent(/Down now for 42m/)
    expect(items[0]).toHaveTextContent('HTTP 502 Bad Gateway')
  })

  it('switches range through the URL and requests that range', async () => {
    const ranges: (string | null)[] = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname === '/api/history') ranges.push(url.searchParams.get('range'))
    })
    const { user, router } = renderApp('/endpoints/jellyfin')
    const history = within(await screen.findByRole('region', { name: 'History' }))
    await history.findByText(/over the last 24 hours, from/)

    await user.click(history.getByRole('link', { name: '7d' }))
    await waitFor(() => {
      expect(router.state.location.href).toBe('/endpoints/jellyfin?range=7d')
    })
    expect(await history.findByText(/over the last 7 days, from/)).toBeInTheDocument()
    expect(history.getByRole('link', { name: '7d' })).toHaveAttribute('aria-current', 'page')
    expect(history.getByRole('link', { name: '24h' })).not.toHaveAttribute('aria-current')
    expect(screen.getAllByText('last 7 days')).toHaveLength(2)
    expect(ranges).toContain('7d')

    router.history.back()
    expect(await history.findByText(/over the last 24 hours, from/)).toBeInTheDocument()
    server.events.removeAllListeners()
  })

  it('falls back to 24h for an invalid range and drops it from the URL', async () => {
    const { router } = renderApp('/endpoints/jellyfin?range=foo')
    expect(await screen.findByText(/over the last 24 hours, from/)).toBeInTheDocument()
    expect(router.state.location.href).toBe('/endpoints/jellyfin')
  })

  it('shows a not-found page for an unknown endpoint', async () => {
    renderApp('/endpoints/nope')
    expect(await screen.findByRole('heading', { name: 'Endpoint not found' })).toBeInTheDocument()
    expect(screen.getByText('nope')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to overview' })).toHaveAttribute('href', '/')
  })

  it('tells an unknown endpoint from the history API when status.json is missing', async () => {
    setScenario('status-missing')
    renderApp('/endpoints/nope')
    expect(await screen.findByRole('heading', { name: 'Endpoint not found' })).toBeInTheDocument()
  })

  it('keeps the header and events when history fails', async () => {
    server.use(
      http.get('/api/history', () =>
        HttpResponse.json({ statusCode: 500, message: 'Internal server error' }, { status: 500 }),
      ),
    )
    renderApp('/endpoints/jellyfin')
    expect(await screen.findByRole('heading', { level: 1, name: 'Jellyfin' })).toBeInTheDocument()
    expect(await screen.findByText('Charts are unavailable right now')).toBeInTheDocument()
    expect(screen.getAllByText('History unavailable')).toHaveLength(2)
    expect(screen.getByText('Status').nextElementSibling).toHaveTextContent('Down')
    expect(await screen.findByText(/Down now/)).toBeInTheDocument()
    expect(screen.queryByTestId('latency-chart')).not.toBeInTheDocument()
  })

  it('shows the history as a table on request', async () => {
    const { user } = renderApp('/endpoints/jellyfin')
    await screen.findByText(/over the last 24 hours, from/)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await user.click(screen.getByText('Show data as a table'))
    const table = await screen.findByRole('table', { name: /History for the last 24 hours/ })
    const rows = within(table).getAllByRole('row')
    expect(rows.length).toBeGreaterThan(200) // 5-minute points over 24 hours, plus the header
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Time', 'Uptime', 'Response time'])
  })
})
