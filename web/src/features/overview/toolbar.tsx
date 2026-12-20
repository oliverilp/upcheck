import { useNavigate } from '@tanstack/react-router'
import { ChevronDownIcon, SearchIcon } from 'lucide-react'
import { useState } from 'react'

import { FILTERS, SORTS, type Filter, type OverviewSearch, type Sort } from '@/lib/search'

const FILTER_LABELS: Record<Filter, string> = { all: 'All', down: 'Down', unstable: 'Unstable' }
const SORT_LABELS: Record<Sort, string> = { name: 'Name', status: 'Status' }

/** Search, filter and sort. All three live in the URL, so a filtered view can be shared. */
export function Toolbar({ search }: { search: OverviewSearch }) {
  const navigate = useNavigate({ from: '/' })

  // Local text so typing never fights the router; follow the URL when it changes elsewhere
  // (Back, "Clear filters").
  const [text, setText] = useState(search.q ?? '')
  const [syncedQ, setSyncedQ] = useState(search.q)
  if (search.q !== syncedQ) {
    setSyncedQ(search.q)
    if ((search.q ?? '') !== text.trim()) setText(search.q ?? '')
  }

  function update(patch: Partial<OverviewSearch>, replace = false) {
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace, resetScroll: false })
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="relative sm:max-w-xs sm:flex-1">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <label htmlFor="endpoint-search" className="sr-only">
          Search endpoints
        </label>
        <input
          id="endpoint-search"
          type="search"
          placeholder="Search endpoints"
          autoComplete="off"
          className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent py-1 pr-2.5 pl-8 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            update({ q: event.target.value.trim() || undefined }, true)
          }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 sm:ml-auto sm:justify-end">
        {/* Toggle buttons: the pressed one is the current filter. */}
        <div role="group" aria-label="Show" className="flex">
          {FILTERS.map((filter) => (
            <button
              key={filter}
              type="button"
              aria-pressed={filter === search.filter}
              onClick={() => {
                if (filter !== search.filter) update({ filter })
              }}
              className="h-7 border border-l-0 border-input bg-transparent px-2.5 text-[0.8rem] font-medium whitespace-nowrap transition-colors outline-none first:rounded-l-[min(var(--radius-md),10px)] first:border-l last:rounded-r-[min(var(--radius-md),10px)] hover:bg-muted hover:text-foreground focus-visible:z-10 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-muted dark:bg-input/30 dark:hover:bg-input/50 dark:aria-pressed:bg-input/60"
            >
              {FILTER_LABELS[filter]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="endpoint-sort" className="text-sm text-muted-foreground">
            Sort
          </label>
          {/* Native select: the platform picker on phones, and no popup library in the bundle. */}
          <div className="relative">
            <select
              id="endpoint-sort"
              value={search.sort}
              onChange={(event) => {
                const next = SORTS.find((value) => value === event.target.value)
                if (next && next !== search.sort) update({ sort: next })
              }}
              className="h-7 w-24 appearance-none rounded-[min(var(--radius-md),10px)] border border-input bg-transparent pr-7 pl-2.5 text-[0.8rem] transition-colors outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
            >
              {SORTS.map((value) => (
                <option key={value} value={value}>
                  {SORT_LABELS[value]}
                </option>
              ))}
            </select>
            <ChevronDownIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
          </div>
        </div>
      </div>
    </div>
  )
}
