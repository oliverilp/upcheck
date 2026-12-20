import { createRootRouteWithContext, HeadContent, Outlet } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'

import { statusQuery } from '@/api/queries'
import { NotFound } from '@/components/common/not-found'
import { SiteDescription } from '@/components/layout/site-description'
import { SiteFooter } from '@/components/layout/site-footer'
import { SiteHeader } from '@/components/layout/site-header'
import { StaleBanner } from '@/components/layout/stale-banner'
import { StatusWatcher } from '@/features/status-watcher'
import { cachedSiteTitle } from '@/lib/site'
import { pageTitle } from '@/lib/title'
import type { RouterContext } from '@/router'

const Devtools =
  import.meta.env.DEV && import.meta.env.MODE !== 'test'
    ? lazy(() => import('@/components/layout/devtools'))
    : null

export const Route = createRootRouteWithContext<RouterContext>()({
  // Start loading status.json right away for every page, without blocking the layout: the
  // header stays visible while a slow request is in flight. Child loaders await what they need.
  loader: ({ context: { queryClient } }) => {
    queryClient.query(statusQuery()).catch(() => undefined)
  },
  // Child routes override the title; the deepest match wins. Every page is a child route, so
  // a URL that matches only the root is the global 404. The site title comes from status.json,
  // which child loaders have awaited by the time heads are computed.
  head: ({ matches, match }) => ({
    meta: [
      {
        title: pageTitle(
          matches.length === 1 ? 'Page not found' : undefined,
          cachedSiteTitle(match.context.queryClient),
        ),
      },
    ],
  }),
  component: RootLayout,
  notFoundComponent: () => <NotFound />,
})

function RootLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <HeadContent />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <StatusWatcher />
      <SiteDescription />
      <SiteHeader />
      <StaleBanner />
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <SiteFooter />
      {Devtools ? (
        <Suspense>
          <Devtools />
        </Suspense>
      ) : null}
    </div>
  )
}
