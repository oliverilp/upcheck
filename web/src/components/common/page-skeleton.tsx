import { Skeleton } from '@/components/ui/skeleton'

export function PageSkeleton() {
  return (
    <div className="space-y-4 py-2" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  )
}
