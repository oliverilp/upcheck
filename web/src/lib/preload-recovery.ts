import { readStorage, writeStorage } from '@/lib/storage'

export const PRELOAD_RELOAD_KEY = 'upcheck-preload-reload'
const RETRY_WINDOW_MS = 60_000

/**
 * After a deploy, a tab opened on the old build asks for chunks that no longer exist. Reload
 * once to pick up the new build. A second failure within a minute is a real error (offline, a
 * broken deploy): leave it to the route's error boundary instead of reloading in a loop.
 */
export function handlePreloadError(
  event: Event,
  { now = Date.now(), reload = () => window.location.reload() } = {},
): void {
  const last = Number(readStorage(PRELOAD_RELOAD_KEY, 'sessionStorage'))
  if (last > 0 && now - last < RETRY_WINDOW_MS) return
  writeStorage(PRELOAD_RELOAD_KEY, String(now), 'sessionStorage')
  event.preventDefault() // Vite rethrows the error unless the event is cancelled.
  reload()
}

export function installPreloadRecovery(): void {
  window.addEventListener('vite:preloadError', (event) => {
    handlePreloadError(event)
  })
}
