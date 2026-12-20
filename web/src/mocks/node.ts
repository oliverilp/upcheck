import { setupServer } from 'msw/node'

import { createHandlers } from '@/mocks/handlers'
import { getScenario } from '@/mocks/scenarios'

export const server = setupServer(...createHandlers(getScenario))
