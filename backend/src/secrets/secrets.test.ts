import type { GetParametersCommandInput, GetParametersCommandOutput } from '@aws-sdk/client-ssm'
import { describe, expect, it } from 'vitest'

import { createEnvSecrets, loadSsmSecrets, MissingSecretError, secretKeysFor } from './index.ts'

describe('secretKeysFor', () => {
  it('lists what the enabled notifiers need', () => {
    expect(secretKeysFor(['discord', 'telegram'])).toEqual([
      'discord-webhook-url',
      'telegram-bot-token',
      'telegram-chat-id',
    ])
    expect(secretKeysFor([])).toEqual([])
  })
})

describe('env secrets', () => {
  it('read the variables and name a missing one', () => {
    const secrets = createEnvSecrets({ TELEGRAM_BOT_TOKEN: '123:abc', DISCORD_WEBHOOK_URL: '' })
    expect(secrets.get('telegram-bot-token')).toBe('123:abc')
    expect(() => secrets.get('discord-webhook-url')).toThrow(MissingSecretError)
    expect(() => secrets.get('discord-webhook-url')).toThrow('DISCORD_WEBHOOK_URL')
  })
})

/** A fake GetParameters that records its calls. */
function fakeSsm(out: GetParametersCommandOutput) {
  const calls: GetParametersCommandInput[] = []
  return {
    calls,
    getParameters: (input: GetParametersCommandInput) => {
      calls.push(input)
      return Promise.resolve(out)
    },
  }
}

const output = (fields: Partial<GetParametersCommandOutput>): GetParametersCommandOutput => ({
  $metadata: {},
  ...fields,
})

describe('SSM secrets', () => {
  it('are read once, decrypted', async () => {
    const ssm = fakeSsm(
      output({
        Parameters: [
          { Name: '/upcheck/telegram-bot-token', Value: '123:abc' },
          { Name: '/upcheck/telegram-chat-id', Value: '-100' },
        ],
      }),
    )
    const secrets = await loadSsmSecrets(
      { getParameters: ssm.getParameters, prefix: '/upcheck/' },
      ['telegram-bot-token', 'telegram-chat-id'],
    )
    expect(ssm.calls).toEqual([
      { Names: ['/upcheck/telegram-bot-token', '/upcheck/telegram-chat-id'], WithDecryption: true },
    ])
    for (let i = 0; i < 3; i++) expect(secrets.get('telegram-chat-id')).toBe('-100')
    expect(ssm.calls).toHaveLength(1)
    expect(() => secrets.get('discord-webhook-url')).toThrow(MissingSecretError)
  })

  it('report missing parameters and skip the call without keys', async () => {
    const ssm = fakeSsm(output({ InvalidParameters: ['/upcheck/discord-webhook-url'] }))
    const deps = { getParameters: ssm.getParameters, prefix: '/upcheck/' }
    const loading = loadSsmSecrets(deps, ['discord-webhook-url'])
    await expect(loading).rejects.toThrow(MissingSecretError)
    await expect(loading).rejects.toThrow('/upcheck/discord-webhook-url')
    await loadSsmSecrets(deps, [])
    expect(ssm.calls).toHaveLength(1)
  })
})
