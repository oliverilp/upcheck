import { lazy } from 'react'

import type { HistoryPoint, HistoryRange } from '@/api/types'

export interface ChartProps {
  points: readonly HistoryPoint[]
  range: HistoryRange
}

// Recharts is large, so the charts load in their own chunk, only on the endpoint page.
// ESLint keeps `recharts` and the chart wrapper out of every other module.
export const LatencyChart = lazy(() => import('@/features/endpoint/charts/latency-chart'))
export const UptimeChart = lazy(() => import('@/features/endpoint/charts/uptime-chart'))
