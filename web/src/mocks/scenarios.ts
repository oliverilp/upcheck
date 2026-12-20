import { MOCK_SCENARIO_KEY } from '@/lib/mock'
import { readStorage, writeStorage } from '@/lib/storage'

export const SCENARIOS = [
  'default',
  'stale',
  'empty',
  'api-down',
  'status-missing',
  'slow',
  'branded',
] as const

export type Scenario = (typeof SCENARIOS)[number]

export function isScenario(value: unknown): value is Scenario {
  return typeof value === 'string' && (SCENARIOS as readonly string[]).includes(value)
}

let current: Scenario = 'default'

export function getScenario(): Scenario {
  return current
}

export function setScenario(scenario: Scenario): void {
  current = scenario
}

/** `?mock=<name>` wins and is remembered for the tab; otherwise the remembered one, or default. */
export function resolveScenario(search: string): Scenario {
  const fromUrl = new URLSearchParams(search).get('mock')
  if (isScenario(fromUrl)) {
    writeStorage(MOCK_SCENARIO_KEY, fromUrl, 'sessionStorage')
    return fromUrl
  }
  const saved = readStorage(MOCK_SCENARIO_KEY, 'sessionStorage')
  return isScenario(saved) ? saved : 'default'
}
