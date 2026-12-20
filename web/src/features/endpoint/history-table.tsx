import { useState } from 'react'

import type { HistoryPoint, HistoryRange } from '@upcheck/contract'
import { formatPointTime } from '@/features/endpoint/chart-format'
import { RANGE_LABEL } from '@/features/endpoint/history-stats'
import { formatLatency, formatUptime } from '@/lib/format'

/** The charts' numbers as a table: reachable without a pointer, and readable by screen readers. */
export function HistoryTable({
  points,
  range,
}: {
  points: readonly HistoryPoint[]
  range: HistoryRange
}) {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="group text-sm"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
      }}
    >
      <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground hover:text-foreground">
        Show data as a table
      </summary>
      {open ? (
        <div className="mt-3 overflow-x-auto rounded-lg border">
          <table className="w-full text-left">
            <caption className="sr-only">
              History for the {RANGE_LABEL[range]}, newest first
            </caption>
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Time
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Uptime
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Response time
                </th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {points.toReversed().map((point) => (
                <tr key={point.t}>
                  <td className="px-3 py-1.5">
                    <time dateTime={point.t}>{formatPointTime(point.t, range)}</time>
                  </td>
                  <td className="px-3 py-1.5 text-right">{formatUptime(point.uptime)}</td>
                  <td className="px-3 py-1.5 text-right">
                    {point.latencyMs === null ? 'No data' : formatLatency(point.latencyMs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  )
}
