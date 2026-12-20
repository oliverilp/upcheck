import { Logger } from '@nestjs/common'
import { once } from 'node:events'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Endpoint } from '../config/app-config.ts'
import { SecretKey } from '../secrets/secret-key.ts'
import { SecretMissingError } from '../secrets/secret-missing.error.ts'
import type { Secrets } from '../secrets/secrets.ts'
import { type Alert, alertText, humanDuration } from './alert.ts'
import { configuredNotifiers } from './configured-notifiers.ts'
import { DiscordNotifier } from './discord-notifier.ts'
import { LogNotifier } from './log-notifier.ts'
import { MultiNotifier } from './multi-notifier.ts'
import type { Notifier } from './notifier.ts'
import { NotifyError } from './notify.error.ts'
import { TelegramNotifier } from './telegram-notifier.ts'

const start = new Date('2026-12-20T09:30:00Z')
const endpoint: Endpoint = {
  id: 'immich',
  name: 'Immich',
  group: 'Home',
  url: 'https://secret-host.example.net/health',
  method: 'GET',
  expectedStatus: [{ min: 200, max: 399 }],
  timeoutMs: 10_000,
  keyword: '',
}
const down: Alert = {
  endpoint,
  transition: {
    endpointId: 'immich',
    from: 'up',
    to: 'down',
    at: start,
    incidentStart: start,
    reason: 'HTTP 502 Bad Gateway',
  },
  pageUrl: 'https://status.example.com/endpoints/immich',
}
const up: Alert = {
  endpoint,
  transition: {
    endpointId: 'immich',
    from: 'down',
    to: 'up',
    at: new Date(start.getTime() + 65 * 60_000),
    incidentStart: start,
    reason: '',
  },
  pageUrl: '',
}

const servers: ReturnType<typeof createServer>[] = []
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
})

async function serve(
  handler: (request: IncomingMessage, body: string, response: ServerResponse) => void,
) {
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => handler(request, body, response))
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('alertText', () => {
  it('describes an outage and a recovery, without the endpoint URL', () => {
    expect(alertText(down)).toBe(
      '🔴 Immich is down\nReason: HTTP 502 Bad Gateway\nSince: 2026-12-20 09:30:00 UTC\nhttps://status.example.com/endpoints/immich',
    )
    expect(alertText(up)).toBe('🟢 Immich is back up\nDown for 1h 5m (since 2026-12-20 09:30 UTC)')
    for (const alert of [down, up]) {
      expect(alertText(alert)).not.toContain('secret-host')
    }
  })
})

describe('humanDuration', () => {
  it.each([
    [45_000, '45s'],
    [12 * 60_000 + 30_000, '12m'],
    [2 * 3_600_000, '2h'],
    [26 * 3_600_000 + 10 * 60_000, '1d 2h'],
    [72 * 3_600_000, '3d'],
  ])('formats %i ms as %s', (ms, want) => {
    expect(humanDuration(ms)).toBe(want)
  })
})

describe('TelegramNotifier', () => {
  it('calls sendMessage', async () => {
    const token = '123456:AAE-secret-token'
    let seen: { path?: string; body?: unknown } = {}
    const url = await serve((request, body, response) => {
      seen = { path: request.url, body: JSON.parse(body) }
      response.end('{"ok":true}')
    })
    await new TelegramNotifier({ token, chatId: '-1001', baseUrl: url }).notify(down)
    expect(seen).toEqual({
      path: `/bot${token}/sendMessage`,
      body: {
        chat_id: '-1001',
        link_preview_options: { is_disabled: true },
        text: alertText(down),
      },
    })
  })
})

describe('DiscordNotifier', () => {
  it('posts the alert without allowing mentions', async () => {
    let seen: { method?: string; contentType?: string; body?: unknown } = {}
    const url = await serve((request, body, response) => {
      seen = {
        method: request.method,
        contentType: request.headers['content-type'],
        body: JSON.parse(body),
      }
      response.statusCode = 204
      response.end()
    })
    await new DiscordNotifier(`${url}/api/webhooks/1/tok`).notify(up)
    expect(seen).toEqual({
      method: 'POST',
      contentType: 'application/json',
      body: { allowed_mentions: { parse: [] }, content: alertText(up) },
    })
  })
})

describe('notifier errors', () => {
  const token = '123456:AAE-secret-token'
  const hookPath = '/api/webhooks/987/very-secret-webhook-token'

  async function refusedUrl() {
    const server = createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    server.close()
    return `http://127.0.0.1:${port}`
  }

  const cases = {
    refused: refusedUrl,
    timeout: () => serve(() => undefined), // never answers
    // A server that echoes the path back must not leak it either.
    rejected: () =>
      serve((request, _, response) => {
        response.statusCode = 401
        response.end(`{"ok":false,"description":"Unauthorized ${request.url ?? ''}"}`)
      }),
  }

  it.each(Object.entries(cases))('never contain the credential (%s)', async (name, makeUrl) => {
    const base = await makeUrl()
    const telegram = new TelegramNotifier({ token, chatId: '1', baseUrl: base })
    const telegramError = await telegram
      .notify(down, AbortSignal.timeout(200))
      .catch((error: unknown) => error)
    expect(telegramError).toBeInstanceOf(NotifyError)
    expect((telegramError as Error).message).toMatch(/^telegram: /)
    expect((telegramError as Error).message).not.toContain('AAE-secret')

    const discord = new DiscordNotifier(base + hookPath)
    const discordError = await discord
      .notify(down, AbortSignal.timeout(200))
      .catch((error: unknown) => error)
    expect(discordError).toBeInstanceOf(NotifyError)
    expect((discordError as Error).message).not.toContain('very-secret-webhook-token')
    expect((discordError as Error).message).not.toContain('/987/')
    expect((discordError as NotifyError).timedOut).toBe(name === 'timeout')
    if (name === 'rejected') {
      expect((discordError as Error).message).toBe(
        'discord: HTTP 401: {"ok":false,"description":"Unauthorized [redacted]"}',
      )
    }
  })
})

/** A notifier that records its calls and can fail or hang. */
function recorder(behaviour: { fail?: string; hang?: boolean } = {}) {
  const calls: Alert[] = []
  const notifier: Notifier = {
    notify: (alert, signal) => {
      calls.push(alert)
      if (behaviour.hang) {
        return new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(signal.reason as Error)),
        )
      }
      return behaviour.fail ? Promise.reject(new Error(behaviour.fail)) : Promise.resolve()
    },
  }
  return { notifier, calls }
}

describe('MultiNotifier', () => {
  it('sends to every notifier and joins the errors', async () => {
    const ok = recorder()
    const failing = recorder({ fail: 'boom' })
    await expect(new MultiNotifier([ok.notifier, failing.notifier]).notify(down)).rejects.toThrow(
      'boom',
    )
    expect([ok.calls.length, failing.calls.length]).toEqual([1, 1])
    await expect(new MultiNotifier([]).notify(down)).resolves.toBeUndefined()
  })

  it('gives each notifier its own timeout', async () => {
    const stuck = recorder({ hang: true })
    const begin = performance.now()
    await expect(new MultiNotifier([stuck.notifier], 100).notify(down)).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    expect(performance.now() - begin).toBeLessThan(1000)
  })
})

describe('LogNotifier', () => {
  it('logs the alert', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    await new LogNotifier().notify(down)
    expect(log).toHaveBeenCalledWith('alert', {
      endpointId: 'immich',
      from: 'up',
      to: 'down',
      text: alertText(down),
    })
  })
})

describe('configuredNotifiers', () => {
  const secretsOf = (values: Partial<Record<SecretKey, string>>): Secrets => ({
    get: (key) => {
      const value = values[key]
      if (value === undefined) {
        throw new SecretMissingError(key)
      }
      return value
    },
  })

  it('builds the enabled notifiers', () => {
    const { notifiers, error } = configuredNotifiers(
      ['telegram', 'discord'],
      secretsOf({
        [SecretKey.telegramBotToken]: 't',
        [SecretKey.telegramChatId]: 'c',
        [SecretKey.discordWebhookUrl]: 'https://d',
      }),
    )
    expect(error).toBeUndefined()
    expect(notifiers).toEqual([expect.any(TelegramNotifier), expect.any(DiscordNotifier)])
  })

  it('names every notifier whose secrets are missing', () => {
    const { notifiers, error } = configuredNotifiers(['telegram', 'discord'], secretsOf({}))
    expect(notifiers).toEqual([])
    expect(error?.message).toBe(
      'telegram: secret is not set: telegram-bot-token\nsecret is not set: telegram-chat-id\n' +
        'discord: secret is not set: discord-webhook-url',
    )
  })
})
