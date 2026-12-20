import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AppProviders } from '@/app-providers'
import { createQueryClient } from '@/lib/query-client'
import { createAppRouter } from '@/router'

/** Renders the real route tree at `url`, with a fresh QueryClient that never retries. */
export function renderApp(url = '/') {
  const queryClient = createQueryClient({ retry: false })
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  const user = userEvent.setup()
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  return { ...result, router, queryClient, user, history }
}
