import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { describe, expect, it, vi } from 'vitest'

import { AppConfig } from '../config/app-config.ts'
import { ConfigModule } from '../config/config.module.ts'
import { SecretsSource } from '../secrets/secrets.ts'
import { NotifierSetup } from './notifier-setup.ts'
import { NotifyModule } from './notify.module.ts'

const config = new AppConfig(
  { url: '' },
  { failureThreshold: 2, recoveryThreshold: 1, notifiers: ['telegram'] },
  [],
)

async function setupWith(
  module: ReturnType<typeof NotifyModule.forLambda>,
  load: SecretsSource['load'],
) {
  const moduleRef = await Test.createTestingModule({ imports: [ConfigModule, module] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(SecretsSource)
    .useValue({ load })
    .compile()
  return moduleRef.get(NotifierSetup)
}

describe('NotifyModule.forLambda', () => {
  it('keeps a failed setup as an error instead of failing the start-up, and logs it', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const setup = await setupWith(NotifyModule.forLambda(), () =>
      Promise.reject(new Error('read SSM parameters: AccessDeniedException')),
    )
    expect(setup.error?.message).toBe('notifier setup: read SSM parameters: AccessDeniedException')
    expect(logged).toHaveBeenCalledWith('notifier setup failed', { error: setup.error?.message })
  })

  it('sets up the configured notifiers', async () => {
    const setup = await setupWith(NotifyModule.forLambda(), () =>
      Promise.resolve({ get: () => 'value' }),
    )
    expect(setup.error).toBeUndefined()
  })
})

describe('NotifyModule.forLocal', () => {
  it('fails the start-up when a secret is missing', async () => {
    await expect(
      setupWith(NotifyModule.forLocal('config'), () =>
        Promise.reject(new Error('secret is not set: UPCHECK_TELEGRAM_BOT_TOKEN')),
      ),
    ).rejects.toThrow('secret is not set')
  })
})
