import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { setScenario } from '@/mocks/scenarios'
import { renderApp } from '@/test/render'

describe('app shell', () => {
  it('shows a friendly 404 inside the layout for unknown paths', async () => {
    renderApp('/nope')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to overview' })).toHaveAttribute('href', '/')
    await waitFor(() => {
      expect(document.title).toBe('Page not found · upcheck')
    })
  })

  it('titles each page', async () => {
    const { router } = renderApp('/')
    await waitFor(() => {
      expect(document.title).toBe('upcheck')
    })
    await router.navigate({ to: '/incidents' })
    await waitFor(() => {
      expect(document.title).toBe('Incidents · upcheck')
    })
    await router.navigate({ to: '/endpoints/$id', params: { id: 'checkout' } })
    await waitFor(() => {
      expect(document.title).toBe('Checkout · upcheck')
    })
    await router.navigate({ to: '/endpoints/$id', params: { id: 'nope' } })
    await waitFor(() => {
      expect(document.title).toBe('Endpoint not found · upcheck')
    })
  })

  it('uses the branding from status.json', async () => {
    setScenario('branded')
    const { router } = renderApp('/')
    const home = await screen.findByRole('link', { name: 'Example Status' })
    expect(home.querySelector('img')).toHaveAttribute('src', '/favicon.svg')
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/^Example Status · Updated/)
    await waitFor(() => {
      expect(document.title).toBe('Example Status')
    })
    await waitFor(() => {
      expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
        'content',
        'Uptime of Example Corp public services.',
      )
    })
    await router.navigate({ to: '/incidents' })
    await waitFor(() => {
      expect(document.title).toBe('Incidents · Example Status')
    })
  })

  it('falls back to the default branding when status.json fails', async () => {
    setScenario('status-missing')
    renderApp('/')
    expect(await screen.findByRole('link', { name: 'upcheck' })).toBeInTheDocument()
  })

  it('marks the current nav link', async () => {
    renderApp('/incidents')
    await screen.findByRole('heading', { name: 'Incidents' })
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const current = nav.querySelector('[aria-current="page"]')
    expect(current).toHaveTextContent('Incidents')
  })
})

describe('theme', () => {
  it('defaults to dark and toggles to light, persisting the choice', async () => {
    const { user } = renderApp('/')
    const html = document.documentElement
    await screen.findByRole('heading', { level: 1 })
    expect(html).toHaveClass('dark')

    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    expect(html).not.toHaveClass('dark')
    expect(html.style.colorScheme).toBe('light')
    expect(localStorage.getItem('upcheck-theme')).toBe('light')
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument()
  })

  it('starts in light when light was saved', async () => {
    localStorage.setItem('upcheck-theme', 'light')
    renderApp('/')
    await screen.findByRole('button', { name: 'Switch to dark theme' })
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('still toggles when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const { user } = renderApp('/')
    await user.click(await screen.findByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement).not.toHaveClass('dark')
  })
})
