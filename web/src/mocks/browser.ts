import { FetchInterceptor } from '@mswjs/interceptors/fetch'
import { defineNetwork, InterceptorSource } from 'msw/experimental'
import { network } from 'virtual:msw'

import { createHandlers } from '@/mocks/handlers'
import { getScenario, resolveScenario, SCENARIOS, setScenario } from '@/mocks/scenarios'

/** Starts the mock network for `pnpm dev:mock`. Never part of a production build. */
export async function startMocking(): Promise<void> {
  const scenario = resolveScenario(window.location.search)
  setScenario(scenario)
  const handlers = createHandlers(getScenario)
  const hint = `Switch with ?mock=${SCENARIOS.join('|')}`

  network.configure({ handlers, onUnhandledFrame: 'bypass' })
  try {
    await network.enable()
    console.info(`[mock] scenario "${scenario}". ${hint}`)
  } catch (error) {
    // Some browsers expose the Service Worker API but refuse to register workers (embedded
    // browsers, some private windows). Mock in the page instead: requests then don't show in
    // the Network panel, but the app behaves the same.
    console.warn('[mock] Service Worker unavailable; mocking fetch in the page instead.', error)
    const inPage = defineNetwork({
      sources: [new InterceptorSource({ interceptors: [new FetchInterceptor()] })],
      handlers,
      onUnhandledFrame: 'bypass',
    })
    inPage.enable()
    console.info(`[mock] scenario "${scenario}" (in-page mode). ${hint}`)
  }
}
