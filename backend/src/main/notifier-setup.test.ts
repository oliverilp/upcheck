import type { GetParametersCommandOutput } from '@aws-sdk/client-ssm'
import { describe, expect, it } from 'vitest'

import { NotifierError } from '../notify/index.ts'
import { testConfig } from '../testing/index.ts'

import { notifierFromSsm } from './notifier-setup.ts'

const config = testConfig(['a'], {
  alerting: { failureThreshold: 2, recoveryThreshold: 1, notifiers: ['telegram'] },
})

function ssm(answer: Partial<GetParametersCommandOutput>) {
  const names: string[][] = []
  return {
    names,
    prefix: '/upcheck/',
    getParameters: (input: { Names?: string[] | undefined }) => {
      names.push(input.Names ?? [])
      return Promise.resolve({ $metadata: {}, ...answer })
    },
  }
}

describe('notifierFromSsm', () => {
  it('reads only what the enabled notifiers need', async () => {
    const parameters = ssm({
      Parameters: [
        { Name: '/upcheck/telegram-bot-token', Value: 't' },
        { Name: '/upcheck/telegram-chat-id', Value: 'c' },
      ],
    })
    const setup = await notifierFromSsm(config, parameters)
    expect(setup.error).toBeUndefined()
    expect(parameters.names).toEqual([['/upcheck/telegram-bot-token', '/upcheck/telegram-chat-id']])
  })

  it('holds the alerts when a parameter is missing', async () => {
    const setup = await notifierFromSsm(
      config,
      ssm({ InvalidParameters: ['/upcheck/telegram-chat-id'] }),
    )
    expect(setup.error?.message).toBe(
      'notifier setup: secret is not set: SSM parameters /upcheck/telegram-chat-id',
    )
    const error = await setup.notifier.notify({} as never).catch((e: unknown) => e)
    expect((error as NotifierError).retryAfterMs).toBe(Number.POSITIVE_INFINITY)
  })

  it('gives up on a hung SSM read', async () => {
    const hung = {
      prefix: '/upcheck/',
      getParameters: (_input: unknown, signal?: AbortSignal) =>
        new Promise<never>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(signal.reason as Error)
          })
        }),
    }
    const begin = performance.now()
    const setup = await notifierFromSsm(config, hung, AbortSignal.timeout(50))
    expect(setup.error?.message).toContain('notifier setup: read SSM parameters')
    expect(performance.now() - begin).toBeLessThan(1000)
  })
})
