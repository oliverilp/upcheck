import type { EndpointStatus } from '@upcheck/contract'

import { Badge } from '@/components/ui/badge'
import { STATUS_META } from '@/lib/status'
import { cn } from '@/lib/utils'

/** Status as icon + text + colour: never colour alone. */
export function StatusPill({ status, className }: { status: EndpointStatus; className?: string }) {
  const meta = STATUS_META[status]
  const Icon = meta.icon
  return (
    <Badge variant="outline" className={cn(meta.pill, className)}>
      <Icon aria-hidden="true" />
      {meta.label}
    </Badge>
  )
}
