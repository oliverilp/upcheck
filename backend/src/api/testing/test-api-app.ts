import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'

import { Clock } from '../../common/clock.ts'
import { AppConfig, type Endpoint } from '../../config/app-config.ts'
import { MemoryStore } from '../../store/memory/memory-store.ts'
import { StoreReader } from '../../store/store-reader.ts'
import type { Bulk } from '../../store/store.types.ts'
import { apiAdapter } from '../api-app.ts'
import { ApiModule } from '../api.module.ts'

/** Mid-hour, so the history windows have a partial last bucket. */
export const TEST_NOW = new Date('2026-12-20T10:17:30Z')

const endpoint = (id: string): Endpoint => ({
  id,
  name: id.toUpperCase(),
  group: 'G',
  url: `https://${id}.example.com`,
  method: 'GET',
  expectedStatus: [{ min: 200, max: 399 }],
  timeoutMs: 10_000,
  keyword: '',
})

/** Two endpoints, a and b. */
export const TEST_CONFIG = new AppConfig(
  { url: '' },
  { failureThreshold: 2, recoveryThreshold: 1, notifiers: [] },
  [endpoint('a'), endpoint('b')],
)

/**
 * The API module on Fastify, initialised but not listening, with TEST_CONFIG, the clock at TEST_NOW
 * and an in-memory store holding `bulk` (or the given reader). Close it after the test.
 */
export async function createTestApiApp(
  bulk: Bulk = {},
  reader?: StoreReader,
): Promise<NestFastifyApplication> {
  const store = new MemoryStore()
  await store.load(bulk)
  const moduleRef = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(AppConfig)
    .useValue(TEST_CONFIG)
    .overrideProvider(StoreReader)
    .useValue(reader ?? store)
    .overrideProvider(Clock)
    .useValue({ now: () => TEST_NOW })
    .compile()
  const app = moduleRef.createNestApplication<NestFastifyApplication>(apiAdapter())
  await app.init()
  await app.getHttpAdapter().getInstance().ready()
  return app
}
