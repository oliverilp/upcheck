import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw/http'
import { beforeEach, describe, expect, it } from 'vitest'

import { COLLAPSED_GROUPS_KEY } from '@/features/overview/overview-page'
import { server } from '@/mocks/node'
import { setScenario } from '@/mocks/scenarios'
import { renderApp } from '@/test/render'
import { freezeTime } from '@/test/time'

const cardNames = () =>
  within(screen.getByRole('main'))
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.textContent)

describe('overview', () => {
  beforeEach(() => {
    freezeTime()
  })

  it('shows the overall banner, groups and cards with status, uptime and latency', async () => {
    renderApp('/')
    expect(
      await screen.findByRole('heading', { name: 'Some systems are down' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/1 of 6 endpoints down/)).toBeInTheDocument()

    const groups = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(groups).toEqual([
      'Some systems are down',
      expect.stringContaining('Home'),
      expect.stringContaining('Infra'),
      expect.stringContaining('Media'),
    ])
    expect(cardNames()).toEqual([
      'Home Assistant',
      'NAS',
      'Router',
      'Immich',
      'Jellyfin',
      'Navidrome',
    ])

    const jellyfin = screen.getByRole('link', { name: 'Jellyfin' }).closest('[data-slot=card]')
    expect(jellyfin).not.toBeNull()
    const card = within(jellyfin as HTMLElement)
    expect(card.getByText('Down')).toBeInTheDocument()
    expect(card.getByText('97.08%')).toBeInTheDocument()
    expect(card.getByText(/\d+ ms/)).toBeInTheDocument()

    const nas = within(screen.getByRole('link', { name: 'NAS' }).closest('[data-slot=card]')!)
    expect(nas.getByText('Unknown')).toBeInTheDocument()
    expect(nas.getByText('No data')).toBeInTheDocument()

    // Group summaries
    // jsdom trims the space after each hidden comma; browsers keep it.
    expect(screen.getByRole('button', { name: /^Media, ?1 down$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Home, ?All up, ?1 unstable$/ })).toBeInTheDocument()
  })

  it('links each card to its endpoint page', async () => {
    renderApp('/')
    expect(await screen.findByRole('link', { name: 'Immich' })).toHaveAttribute(
      'href',
      '/endpoints/immich',
    )
  })

  it('sorts groups worst first through the URL', async () => {
    const { user, router } = renderApp('/')
    await screen.findByRole('link', { name: 'Jellyfin' })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'status')
    await waitFor(() => {
      expect(router.state.location.href).toBe('/?sort=status')
    })
    expect(cardNames()).toEqual([
      'Jellyfin',
      'Immich',
      'Navidrome',
      'NAS',
      'Router',
      'Home Assistant',
    ])
    expect(screen.getByRole('button', { name: 'Down' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('filters through the URL', async () => {
    const { user, router } = renderApp('/')
    await screen.findByRole('link', { name: 'Jellyfin' })

    await user.click(screen.getByRole('button', { name: 'Down' }))
    await waitFor(() => {
      expect(router.state.location.href).toBe('/?filter=down')
    })
    expect(cardNames()).toEqual(['Jellyfin'])

    await user.click(screen.getByRole('button', { name: 'Unstable' }))
    await waitFor(() => {
      expect(cardNames()).toEqual(['Home Assistant'])
    })
  })

  it('searches through the URL and offers to clear filters when nothing matches', async () => {
    const { user, router } = renderApp('/')
    const box = await screen.findByRole('searchbox', { name: 'Search endpoints' })
    await user.type(box, 'jelly')
    await waitFor(() => {
      expect(router.state.location.href).toBe('/?q=jelly')
    })
    expect(cardNames()).toEqual(['Jellyfin'])

    await user.type(box, 'zzz')
    expect(await screen.findByText('Nothing matches your filters')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Clear filters' }))
    await waitFor(() => {
      expect(router.state.location.href).toBe('/')
    })
    expect(box).toHaveValue('')
    expect(cardNames()).toHaveLength(6)
  })

  it('sorts by status from the URL', async () => {
    renderApp('/?sort=status')
    await screen.findByRole('link', { name: 'Jellyfin' })
    expect(cardNames()).toEqual([
      'Jellyfin',
      'Immich',
      'Navidrome',
      'NAS',
      'Router',
      'Home Assistant',
    ])
  })

  it('falls back to defaults for invalid search params', async () => {
    const { router } = renderApp('/?filter=x&sort=nope')
    await screen.findByRole('link', { name: 'Jellyfin' })
    expect(cardNames()).toHaveLength(6)
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => {
      expect(router.state.location.href).toBe('/')
    })
  })

  it('remembers collapsed groups', async () => {
    const first = renderApp('/')
    const media = await screen.findByRole('button', { name: /Media/ })
    expect(media).toHaveAttribute('aria-expanded', 'true')
    await first.user.click(media)
    expect(media).toHaveAttribute('aria-expanded', 'false')
    expect(JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? '[]')).toEqual(['Media'])
    first.unmount()

    renderApp('/')
    expect(await screen.findByRole('button', { name: /Media/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByRole('link', { name: 'Jellyfin' })).not.toBeInTheDocument()
  })

  it('warns when monitoring data is delayed', async () => {
    setScenario('stale')
    renderApp('/')
    expect(await screen.findByText('Monitoring data is delayed')).toBeInTheDocument()
    expect(screen.getByText(/Last update/)).toHaveTextContent('Last update 9 min ago')
  })

  it('shows an error panel with Retry when status.json fails, keeping the header', async () => {
    server.use(http.get('/status.json', () => new HttpResponse('boom', { status: 500 })))
    const { user } = renderApp('/')
    expect(await screen.findByText("Can't load monitoring data")).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()

    server.resetHandlers()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('heading', { name: 'Some systems are down' }),
    ).toBeInTheDocument()
  })

  it('shows the empty state when nothing is monitored', async () => {
    setScenario('empty')
    renderApp('/')
    expect(await screen.findByText('No endpoints yet')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('shows "Updated … ago" in the footer', async () => {
    renderApp('/')
    const footer = await screen.findByRole('contentinfo')
    await waitFor(() => {
      expect(footer).toHaveTextContent(/Updated (just now|\d+ s ago)/)
    })
  })
})
