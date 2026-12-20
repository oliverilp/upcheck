import { useMemo } from 'react'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { ChartProps } from '@/features/endpoint/charts'
import { FOCUS_RING, TooltipRow } from '@/features/endpoint/charts/recharts-kit'
import {
  formatPointTime,
  formatTick,
  payloadTime,
  timeTicks,
} from '@/features/endpoint/chart-format'
import { RANGE_LABEL } from '@/features/endpoint/history-stats'
import { formatUptime } from '@/lib/format'

const config = {
  uptime: { label: 'Uptime', color: 'var(--chart-1)' },
} satisfies ChartConfig

const formatPercentTick = (value: number) => `${Math.round(value * 100)}%`

/** Uptime per bucket as a step area: each bucket's value holds until the next one starts. */
export default function UptimeChart({ points, range }: ChartProps) {
  const data = useMemo(
    () => points.map((p) => ({ time: Date.parse(p.t), uptime: p.uptime })),
    [points],
  )
  const ticks = useMemo(() => {
    const first = data[0]?.time
    const last = data.at(-1)?.time
    return first === undefined || last === undefined ? [] : timeTicks(first, last, range)
  }, [data, range])
  return (
    <ChartContainer config={config} className={`${FOCUS_RING} aspect-auto h-40 w-full sm:h-44`}>
      <AreaChart
        data={data}
        accessibilityLayer
        title={`Uptime chart, ${RANGE_LABEL[range]}. Use the arrow keys to read points.`}
        margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="time"
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          ticks={ticks}
          interval="equidistantPreserveStart"
          tickFormatter={(value: number) => formatTick(value, range)}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={40}
        />
        <YAxis
          domain={[0, 1]}
          ticks={[0, 0.5, 1]}
          tickFormatter={formatPercentTick}
          tickLine={false}
          axisLine={false}
          width={56}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const time = payloadTime(payload)
                return time === undefined ? null : formatPointTime(time, range)
              }}
              formatter={(value) => (
                <TooltipRow
                  label="Uptime"
                  value={typeof value === 'number' ? formatUptime(value) : 'No data'}
                />
              )}
            />
          }
        />
        <Area
          dataKey="uptime"
          type="stepAfter"
          stroke="var(--color-uptime)"
          strokeWidth={2}
          strokeLinejoin="round"
          fill="var(--color-uptime)"
          fillOpacity={0.1}
          activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  )
}
