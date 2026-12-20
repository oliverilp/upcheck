import { useSyncExternalStore } from 'react'

/** status.json is rewritten every minute; three minutes without an update means trouble. */
export const STALE_AFTER_MS = 3 * 60_000

const TICK_MS = 15_000

// One shared ticker for every relative time and the stale check, so they all agree and the
// stale banner still appears when polling keeps failing.
const listeners = new Set<() => void>()
let snapshot: number | null = null
let timer: ReturnType<typeof setInterval> | undefined

function tick() {
  snapshot = Date.now()
  for (const listener of listeners) listener()
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') tick()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    timer = setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      snapshot = null // the next first render reads a fresh time
    }
  }
}

function getSnapshot() {
  snapshot ??= Date.now()
  return snapshot
}

/** Current time in ms, updated every 15 s (and when the tab becomes visible again). */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** True when `generatedAt` is more than three minutes old. A future timestamp is never stale. */
export function isStale(generatedAt: string, now: number): boolean {
  const age = now - Date.parse(generatedAt)
  return Number.isFinite(age) && age > STALE_AFTER_MS
}
