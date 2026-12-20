import { GetParametersCommand, type SSMClient } from '@aws-sdk/client-ssm'
import { describe, expect, it, vi } from 'vitest'

import { EnvSecretsSource } from './env-secrets-source.ts'
import { SecretKey, secretKeysFor } from './secret-key.ts'
import { SecretMissingError } from './secret-missing.error.ts'
import { SsmSecretsSource } from './ssm-secrets-source.ts'

describe('secretKeysFor', () => {
  it('lists the secrets of the enabled notifiers', () => {
    expect(secretKeysFor(['discord', 'telegram'])).toEqual([
      SecretKey.discordWebhookUrl,
      SecretKey.telegramBotToken,
      SecretKey.telegramChatId,
    ])
    expect(secretKeysFor([])).toEqual([])
  })
})

describe('EnvSecretsSource', () => {
  it('reads environment variables and names a missing one', async () => {
    const secrets = await new EnvSecretsSource({
      TELEGRAM_BOT_TOKEN: '123:abc',
      DISCORD_WEBHOOK_URL: '',
    }).load()
    expect(secrets.get(SecretKey.telegramBotToken)).toBe('123:abc')
    expect(() => secrets.get(SecretKey.discordWebhookUrl)).toThrow(
      new SecretMissingError('DISCORD_WEBHOOK_URL'),
    )
  })
})

/** An SSM client whose send() returns the given GetParameters output. */
function fakeSsm(output: object) {
  const send = vi.fn((command: unknown) => {
    expect(command).toBeInstanceOf(GetParametersCommand)
    return Promise.resolve(output)
  })
  return { client: { send } as unknown as SSMClient, send }
}

describe('SsmSecretsSource', () => {
  it('reads every secret in one decrypting call', async () => {
    const { client, send } = fakeSsm({
      Parameters: [
        { Name: '/upcheck/telegram-bot-token', Value: '123:abc' },
        { Name: '/upcheck/telegram-chat-id', Value: '-100' },
      ],
    })
    const secrets = await new SsmSecretsSource(client, '/upcheck/').load([
      SecretKey.telegramBotToken,
      SecretKey.telegramChatId,
    ])
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0]?.[0] as GetParametersCommand).input).toEqual({
      Names: ['/upcheck/telegram-bot-token', '/upcheck/telegram-chat-id'],
      WithDecryption: true,
    })
    for (let i = 0; i < 3; i++) {
      expect(secrets.get(SecretKey.telegramChatId)).toBe('-100')
    }
    expect(send).toHaveBeenCalledTimes(1)
    expect(() => secrets.get(SecretKey.discordWebhookUrl)).toThrow(SecretMissingError)
  })

  it('names missing parameters', async () => {
    const { client, send } = fakeSsm({ InvalidParameters: ['/upcheck/discord-webhook-url'] })
    const source = new SsmSecretsSource(client, '/upcheck/')
    await expect(source.load([SecretKey.discordWebhookUrl])).rejects.toThrow(
      'secret is not set: SSM parameters /upcheck/discord-webhook-url',
    )
    await source.load([])
    expect(send).toHaveBeenCalledTimes(1) // no keys, no call
  })
})
