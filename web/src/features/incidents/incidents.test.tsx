import { act, screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw/http'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setScenario } from '@/mocks/scenarios'
import { server } from '@/mocks/node'
import { renderApp } from '@/test/render'
import { FIXED_NOW, freezeTime } from '@/test/time'

const section = (name: string) => within(screen.getByRole('region', { name }))

describe('incidents page', () => {
  beforeEach(() => {
    freezeTime()
  })

  it('lists ongoing incidents first, then resolved ones newest first with durations', async () => {
    renderApp('/incidents')
    expect(await screen.findByRole('heading', { level: 1, name: 'Incidents' })).toBeInTheDocument()

    const ongoing = await screen.findByRole('region', { name: 'Ongoing' })
    const ongoingRows = within(ongoing).getAllByRole('listitem')
    expect(ongoingRows).toHaveLength(1)
    expect(ongoingRows[0]).toHaveTextContent('Jellyfin')
    expect(ongoingRows[0]).toHaveTextContent('Ongoing')
    expect(ongoingRows[0]).toHaveTextContent('HTTP 502 Bad Gateway')
    expect(ongoingRows[0]).toHaveTextContent('Down for 42m')

    const resolved = section('Resolved').getAllByRole('listitem')
    expect(resolved.length).toBeGreaterThan(3)
    expect(resolved[0]).toHaveTextContent('Home Assistant')
    expect(resolved[0]).toHaveTextContent('Lasted 7m')
    expect(resolved[2]).toHaveTextContent('Router')
    expect(resolved[2]).toHaveTextContent('Lasted 1h 5m')
    const started = resolved.map((row) => row.querySelector('time')?.getAttribute('dateTime') ?? '')
    expect(started).toEqual([...started].sort().reverse())
  })

  it('links endpoint names to their pages', async () => {
    renderApp('/incidents')
    const ongoing = await screen.findByRole('region', { name: 'Ongoing' })
    expect(within(ongoing).getByRole('link', { name: 'Jellyfin' })).toHaveAttribute(
      'href',
      '/endpoints/jellyfin',
    )
  })

  it('shows the raw id, without a link, for an endpoint missing from status.json', async () => {
    server.use(
      http.get('/api/incidents', () =>
        HttpResponse.json({
          incidents: [
            {
              endpointId: 'old-server',
              startedAt: '2026-12-01T10:00:00Z',
              endedAt: '2026-12-01T10:30:00Z',
              durationSec: 1800,
              reason: 'Connection refused',
            },
          ],
        }),
      ),
    )
    renderApp('/incidents')
    const resolved = await screen.findByRole('region', { name: 'Resolved' })
    expect(within(resolved).getByText('old-server')).toBeInTheDocument()
    expect(within(resolved).queryByRole('link')).not.toBeInTheDocument()
    expect(within(resolved).getByText('Lasted 30m')).toBeInTheDocument()
    expect(section('Ongoing').getByText('No ongoing incidents.')).toBeInTheDocument()
  })

  it('keeps the ongoing duration ticking', async () => {
    // Fake the shared 15 s ticker too (MSW and Query use setTimeout, which stays real).
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: FIXED_NOW })
    renderApp('/incidents')
    const ongoing = await screen.findByRole('region', { name: 'Ongoing' })
    expect(within(ongoing).getByText('Down for 42m')).toBeInTheDocument()

    act(() => {
      vi.setSystemTime(FIXED_NOW.getTime() + 3 * 60_000)
      vi.advanceTimersByTime(15_000)
    })
    expect(within(ongoing).getByText('Down for 45m')).toBeInTheDocument()
  })

  it('shows an empty state when there are no incidents', async () => {
    setScenario('empty')
    renderApp('/incidents')
    expect(await screen.findByText('No incidents yet')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Ongoing' })).not.toBeInTheDocument()
  })

  it('shows an error with a retry when the API fails', async () => {
    setScenario('api-down')
    const { user } = renderApp('/incidents')
    expect(await screen.findByText("Can't load incidents")).toBeInTheDocument()
    expect(screen.getByText('The server answered HTTP 502.')).toBeInTheDocument()

    setScenario('default')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('region', { name: 'Ongoing' })).toBeInTheDocument()
  })
})
