import { CircleCheckIcon, CircleHelpIcon, CircleXIcon, TriangleAlertIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { EndpointStatus, OverallStatus } from '@upcheck/contract'

interface StatusMeta {
  label: string
  icon: LucideIcon
  /** Text colour class (status colours pass 4.5:1 on background and card in both themes). */
  text: string
  /** Pill styles: tinted background plus border, so the shape differs and not only the hue. */
  pill: string
  /** Solid fill for bars and dots. */
  fill: string
}

export const STATUS_META: Record<EndpointStatus, StatusMeta> = {
  up: {
    label: 'Up',
    icon: CircleCheckIcon,
    text: 'text-up-ink',
    pill: 'border-up/30 bg-up/10 text-up-ink',
    fill: 'bg-up',
  },
  down: {
    label: 'Down',
    icon: CircleXIcon,
    text: 'text-down-ink',
    pill: 'border-down/40 bg-down/10 text-down-ink',
    fill: 'bg-down',
  },
  unknown: {
    label: 'Unknown',
    icon: CircleHelpIcon,
    text: 'text-unknown',
    pill: 'border-unknown/40 border-dashed bg-transparent text-unknown',
    fill: 'bg-unknown',
  },
}

export const OVERALL_META: Record<
  OverallStatus,
  { headline: string; icon: LucideIcon; text: string; ring: string }
> = {
  operational: {
    headline: 'All systems operational',
    icon: CircleCheckIcon,
    text: 'text-up-ink',
    ring: 'ring-up/30',
  },
  degraded: {
    headline: 'Some systems are down',
    icon: TriangleAlertIcon,
    text: 'text-warn-ink',
    ring: 'ring-warn/40',
  },
  outage: {
    headline: 'Major outage',
    icon: CircleXIcon,
    text: 'text-down-ink',
    ring: 'ring-down/40',
  },
}

/** Sort weight: problems first. */
export const STATUS_RANK: Record<EndpointStatus, number> = { down: 0, unknown: 1, up: 2 }
