import { Link } from '@tanstack/react-router'

import { LogoMark } from '@/components/layout/logo-mark'
import { RefreshButton } from '@/components/layout/refresh-button'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { DEFAULT_SITE_TITLE, useSite } from '@/lib/site'

const navLink =
  'rounded-md px-2 py-1 text-muted-foreground transition-colors hover:text-foreground data-[status=active]:font-medium data-[status=active]:text-foreground'

export function SiteHeader() {
  const { data: site, isPending } = useSite()
  // While status.json loads, keep the space but show nothing, so a custom title or logo
  // doesn't replace the default with a flash.
  const title = site?.title ?? (isPending ? '' : DEFAULT_SITE_TITLE)

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4 sm:gap-6">
        <Link
          to="/"
          aria-label={title || DEFAULT_SITE_TITLE}
          className="flex min-w-0 items-center gap-2 font-semibold tracking-tight"
        >
          {site?.logoUrl ? (
            <img src={site.logoUrl} alt="" className="size-6 shrink-0 rounded-md object-contain" />
          ) : isPending ? (
            <span className="size-6 shrink-0" />
          ) : (
            <LogoMark className="size-6 shrink-0" />
          )}
          <span className="truncate">{title}</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-sm">
          <Link to="/" activeOptions={{ exact: true, includeSearch: false }} className={navLink}>
            Overview
          </Link>
          <Link to="/incidents" className={navLink}>
            Incidents
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <RefreshButton />
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
