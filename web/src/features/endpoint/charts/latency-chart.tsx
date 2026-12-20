import { useMemo } from 'react'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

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
  niceTicks,
  payloadTime,
  timeTicks,
} from '@/features/endpoint/chart-format'
import { RANGE_LABEL } from '@/features/endpoint/history-stats'
import { formatLatency } from '@/lib/format'

const config = {
  latency: { label: 'Response time', color: 'var(--chart-1)' },
} satisfies ChartConfig

/** One series, so no legend: the card's heading names it. Gaps stay gaps (no checks there). */
export default function LatencyChart({ points, range }: ChartProps) {
  const data = useMemo(
    () => points.map((p) => ({ time: Date.parse(p.t), latency: p.latencyMs })),
    [points],
  )
  const yTicks = useMemo(() => niceTicks(Math.max(0, ...data.map((d) => d.latency ?? 0))), [data])
  const ticks = useMemo(() => {
    const first = data[0]?.time
    const last = data.at(-1)?.time
    return first === undefined || last === undefined ? [] : timeTicks(first, last, range)
  }, [data, range])
  return (
    <ChartContainer config={config} className={`${FOCUS_RING} aspect-auto h-48 w-full sm:h-56`}>
      <LineChart
        data={data}
        accessibilityLayer
        title={`Response time chart, ${RANGE_LABEL[range]}. Use the arrow keys to read points.`}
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
          // Recharts wraps tick text at spaces; keep "600 ms" on one line.
          tickFormatter={(value: number) => formatLatency(value).replace(' ', '\u00a0')}
          tickLine={false}
          axisLine={false}
          width={56}
          domain={[0, yTicks.at(-1) ?? 'auto']}
          ticks={yTicks}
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
                  label="Response time"
                  value={typeof value === 'number' ? formatLatency(value) : 'No data'}
                />
              )}
            />
          }
        />
        <Line
          dataKey="latency"
          type="monotone"
          stroke="var(--color-latency)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}
