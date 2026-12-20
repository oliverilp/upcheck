import { Link } from '@tanstack/react-router'

import type { HistoryRange } from '@upcheck/contract'
import { RANGES } from '@/lib/search'

const LABELS: Record<HistoryRange, string> = { '24h': '24h', '7d': '7d', '30d': '30d', '1y': '1y' }

/** Links styled like a tab list: each range is a real URL, and hovering one preloads it. */
export function RangeTabs({ id }: { id: string }) {
  return (
    <nav aria-label="Time range" className="inline-flex rounded-lg bg-muted p-[3px]">
      {RANGES.map((value) => (
        <Link
          key={value}
          to="/endpoints/$id"
          params={{ id }}
          // Keep any other search params, so the current tab still matches exactly.
          search={(prev) => ({ ...prev, range: value })}
          resetScroll={false}
          // Exact, so the default range (stripped from the URL, so `{}`) isn't a partial match
          // for every other range. Link sets aria-current and data-status on the active one.
          activeOptions={{ exact: true }}
          className="rounded-md px-3 py-1 text-sm font-medium text-foreground/60 transition-colors hover:text-foreground data-[status=active]:bg-background data-[status=active]:text-foreground data-[status=active]:shadow-sm dark:text-muted-foreground dark:data-[status=active]:bg-input/40"
        >
          {LABELS[value]}
        </Link>
      ))}
    </nav>
  )
}
