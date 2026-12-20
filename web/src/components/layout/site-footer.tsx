import { useQuery } from '@tanstack/react-query'

import { statusQuery } from '@/api/queries'
import { RelativeTime } from '@/components/common/relative-time'
import { activeMockScenario, isMockMode } from '@/lib/mock'
import { DEFAULT_SITE_TITLE } from '@/lib/site'

export function SiteFooter() {
  const { data } = useQuery({
    ...statusQuery(),
    select: (status) => ({ generatedAt: status.generatedAt, title: status.site.title }),
  })

  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted-foreground">
        <span>
          {data?.title ?? DEFAULT_SITE_TITLE}
          {data ? (
            <>
              {' · '}Updated <RelativeTime date={data.generatedAt} />
            </>
          ) : null}
        </span>
        {isMockMode() ? (
          <span className="rounded-md border border-dashed px-2 py-0.5 font-mono">
            Mock: {activeMockScenario()}
          </span>
        ) : null}
      </div>
    </footer>
  )
}
