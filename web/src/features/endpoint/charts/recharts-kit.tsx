/**
 * The chart wrapper hides the SVG outline; with the keyboard layer the SVG takes focus, so it
 * needs a visible ring (WCAG 2.4.7).
 */
export const FOCUS_RING =
  '[&_.recharts-surface:focus-visible]:rounded-sm [&_.recharts-surface:focus-visible]:outline-2 [&_.recharts-surface:focus-visible]:outline-solid [&_.recharts-surface:focus-visible]:outline-offset-4 [&_.recharts-surface:focus-visible]:outline-ring'

/** Tooltip row: a short line key in the series colour, the value first and strongest. */
export function TooltipRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex w-full items-center gap-2">
      <span aria-hidden="true" className="h-0.5 w-3 shrink-0 rounded-full bg-chart-1" />
      <span className="font-medium text-foreground tabular-nums">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </div>
  )
}
