import { Link } from '@tanstack/react-router'

import { LogoMark } from '@/components/layout/logo-mark'
import { RefreshButton } from '@/components/layout/refresh-button'
import { ThemeToggle } from '@/components/layout/theme-toggle'

const navLink =
  'rounded-md px-2 py-1 text-muted-foreground transition-colors hover:text-foreground data-[status=active]:font-medium data-[status=active]:text-foreground'

export function SiteHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4 sm:gap-6">
        <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <LogoMark className="size-6" />
          <span>upcheck</span>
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
