import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { AppProviders } from '@/app-providers'
import { installPreloadRecovery } from '@/lib/preload-recovery'
import { createQueryClient } from '@/lib/query-client'
import { createAppRouter } from '@/router'

import './styles.css'

installPreloadRecovery()

const queryClient = createQueryClient()
const router = createAppRouter({ queryClient })

function render() {
  const container = document.getElementById('root')
  if (!container) return
  createRoot(container).render(
    <StrictMode>
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  )
}

async function startMockingInDev() {
  // Inlined condition so production builds drop the import (and MSW) entirely.
  if (import.meta.env.DEV && import.meta.env.VITE_MOCK === '1') {
    const { startMocking } = await import('@/mocks/browser')
    await startMocking()
  }
}

void startMockingInDev().finally(render)
