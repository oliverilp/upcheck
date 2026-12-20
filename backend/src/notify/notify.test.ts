import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import type { Endpoint } from '../config/index.ts'
import { createEnvSecrets } from '../secrets/index.ts'
import { createRecordingLogger } from '../testing/index.ts'

import {
  alertText,
  combineNotifiers,
  createDiscordNotifier,
  createLogNotifier,
  createTelegramNotifier,
  humanDuration,
  NotifierError,
  notifiersFromConfig,
  type Alert,
  type Notifier,
} from './index.ts'

const start = Date.UTC(2026, 11, 20, 9, 30) / 1000
const endpoint: Endpoint = {
  id: 'website',
  name: 'Website',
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
    endpointId: 'website',
    from: 'up',
    to: 'down',
    at: start,
    incidentStart: start,
    reason: 'HTTP 502 Bad Gateway',
  },
  pageUrl: 'https://status.example.com/endpoints/website',
}
const up: Alert = {
  endpoint,
  transition: {
    endpointId: 'website',
    from: 'down',
    to: 'up',
    at: start + 65 * 60,
    incidentStart: start,
    reason: '',
  },
  pageUrl: '',
}

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function server(handler: RequestListener): Promise<string> {
  const srv = createServer(handler)
  closers.push(() => {
    srv.closeAllConnections()
    srv.close()
  })
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
}

async function readJson(req: Parameters<RequestListener>[0]): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
}

describe('alert text', () => {
  it('never shows the URL', () => {
    expect(alertText(down)).toBe(
      '🔴 Website is down\nReason: HTTP 502 Bad Gateway\nSince: 2026-12-20 09:30:00 UTC\nhttps://status.example.com/endpoints/website',
    )
    expect(alertText(up)).toBe('🟢 Website is back up\nDown for 1h 5m (since 2026-12-20 09:30 UTC)')
    for (const alert of [down, up]) expect(alertText(alert)).not.toContain('secret-host')
  })

  it.each([
    [45, '45s'],
    [12 * 60 + 30, '12m'],
    [2 * 3600, '2h'],
    [26 * 3600 + 10 * 60, '1d 2h'],
    [72 * 3600, '3d'],
  ])('humanDuration(%d) = %s', (seconds, want) => {
    expect(humanDuration(seconds)).toBe(want)
  })
})

describe('Telegram', () => {
  it('calls sendMessage', async () => {
    const token = '123456:AAE-secret-token'
    const seen: { path?: string | undefined; body?: Record<string, unknown> } = {}
    const url = await server((req, res) => {
      seen.path = req.url
      void readJson(req).then((body) => {
        seen.body = body
        res.end('{"ok":true}')
      })
    })
    await createTelegramNotifier({ token, chatId: '-1001', baseUrl: url, fetch }).notify(down)
    expect(seen.path).toBe(`/bot${token}/sendMessage`)
    expect(seen.body).toEqual({
      chat_id: '-1001',
      link_preview_options: { is_disabled: true },
      text: alertText(down),
    })
  })
})

describe('Discord', () => {
  it('posts to the webhook without allowing mentions', async () => {
    const seen: {
      method?: string | undefined
      type?: string | undefined
      body?: Record<string, unknown>
    } = {}
    const url = await server((req, res) => {
      seen.method = req.method
      seen.type = req.headers['content-type']
      void readJson(req).then((body) => {
        seen.body = body
        res.writeHead(204).end()
      })
    })
    await createDiscordNotifier({ webhookUrl: `${url}/api/webhooks/1/tok`, fetch }).notify(up)
    expect(seen).toEqual({
      method: 'POST',
      type: 'application/json',
      // Without allowed_mentions a name like @everyone could ping the channel.
      body: { allowed_mentions: { parse: [] }, content: alertText(up) },
    })
  })
})

describe('credentials', () => {
  it.each(['refused', 'timeout', 'rejected'] as const)(
    'never appear in errors (%s)',
    async (failure) => {
      const token = '123456:AAE-secret-token'
      const hookPath = '/api/webhooks/987/very-secret-webhook-token'
      const refused = await server(() => undefined)
      closers.pop()?.() // closed: connections are refused
      const base = {
        refused,
        timeout: await server(() => undefined), // never answers
        // A server that echoes the path back must not leak it either.
        rejected: await server((req, res) =>
          res.writeHead(401).end(`{"ok":false,"description":"Unauthorized ${req.url ?? ''}"}`),
        ),
      }[failure]

      const telegram = createTelegramNotifier({ token, chatId: '1', baseUrl: base, fetch })
      const discord = createDiscordNotifier({ webhookUrl: base + hookPath, fetch })
      for (const [notifier, secrets] of [
        [telegram, [token, 'AAE-secret']],
        [discord, ['very-secret-webhook-token', '/987/']],
      ] as const) {
        const error = await notifier.notify(down, AbortSignal.timeout(200)).then(
          () => undefined,
          (e: unknown) => e,
        )
        expect(error).toBeInstanceOf(NotifierError)
        for (const secret of secrets) expect(String(error)).not.toContain(secret)
        expect((error as NotifierError).timedOut).toBe(failure === 'timeout')
      }
    },
  )
})

describe('combineNotifiers', () => {
  function recorder(behaviour: { error?: Error; waitMs?: number } = {}) {
    const calls: Alert[] = []
    const notifier: Notifier = {
      notify(alert, signal) {
        calls.push(alert)
        if (behaviour.waitMs === undefined)
          return behaviour.error ? Promise.reject(behaviour.error) : Promise.resolve()
        return new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, behaviour.waitMs)
          signal?.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(signal.reason as Error)
          })
        })
      },
    }
    return { calls, notifier }
  }

  it('sends to all and joins the errors', async () => {
    const ok = recorder()
    const failing = recorder({ error: new Error('boom') })
    await expect(combineNotifiers([ok.notifier, failing.notifier]).notify(down)).rejects.toThrow(
      'boom',
    )
    expect([ok.calls.length, failing.calls.length]).toEqual([1, 1])
    await expect(combineNotifiers([]).notify(down)).resolves.toBeUndefined()
  })

  it('times out each notifier', async () => {
    const stuck = recorder({ waitMs: 60_000 })
    const begin = performance.now()
    const error = await combineNotifiers([stuck.notifier], 100)
      .notify(down)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotifierError)
    expect((error as NotifierError).timedOut).toBe(true)
    expect(performance.now() - begin).toBeLessThan(1000)
  })

  it('asks for the longest Retry-After', async () => {
    const limited = (retryAfterMs: number) =>
      recorder({ error: new NotifierError('HTTP 429', { retryAfterMs }) }).notifier
    const error = await combineNotifiers([limited(1000), recorder().notifier, limited(3000)])
      .notify(down)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotifierError)
    expect((error as NotifierError).retryAfterMs).toBe(3000)
  })
})

describe('rate limits and cancelling', () => {
  it.each([
    ['the Retry-After header', { 'retry-after': '2' }, '{"ok":false}', 2000],
    ["Telegram's retry_after", {}, '{"ok":false,"parameters":{"retry_after":5}}', 5000],
    ["Discord's retry_after", {}, '{"message":"limited","retry_after":0.64}', 640],
  ])('reads the wait from %s', async (_, headers, body, want) => {
    const url = await server((_req, res) => res.writeHead(429, headers).end(body))
    const error = await createDiscordNotifier({ webhookUrl: `${url}/hook`, fetch })
      .notify(down)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotifierError)
    expect((error as NotifierError).retryAfterMs).toBe(want)
  })

  it('has no wait for other failures', async () => {
    const url = await server((_req, res) => res.writeHead(503, { 'retry-after': '2' }).end())
    const error = await createDiscordNotifier({ webhookUrl: `${url}/hook`, fetch })
      .notify(down)
      .catch((e: unknown) => e)
    expect((error as NotifierError).retryAfterMs).toBeUndefined()
  })

  it('says cancelled, not timed out, when the caller cancels', async () => {
    const url = await server(() => undefined) // never answers
    const controller = new AbortController()
    const sent = createDiscordNotifier({ webhookUrl: `${url}/hook`, fetch }).notify(
      down,
      controller.signal,
    )
    controller.abort()
    const error = await sent.catch((e: unknown) => e)
    expect(String(error)).toContain('send: cancelled')
    expect((error as NotifierError).timedOut).toBe(false)
  })
})

describe('the log notifier', () => {
  it('logs the alert', async () => {
    const logger = createRecordingLogger()
    await createLogNotifier(logger).notify(down)
    expect(logger.lines).toEqual([
      {
        level: 'info',
        message: 'alert',
        attributes: { endpointId: 'website', from: 'up', to: 'down', text: alertText(down) },
      },
    ])
  })
})

describe('notifiersFromConfig', () => {
  it('builds every notifier and names each missing secret', () => {
    const all = createEnvSecrets({
      TELEGRAM_BOT_TOKEN: 't',
      TELEGRAM_CHAT_ID: 'c',
      DISCORD_WEBHOOK_URL: 'https://d',
    })
    const built = notifiersFromConfig(['telegram', 'discord'], all, { fetch })
    expect(built.notifiers).toHaveLength(2)
    expect(built.error).toBeUndefined()

    const missing = notifiersFromConfig(['telegram', 'discord'], createEnvSecrets({}), { fetch })
    expect(missing.notifiers).toHaveLength(0)
    expect(missing.error?.message).toContain('telegram')
    expect(missing.error?.message).toContain('discord')
    expect(missing.error?.message).toContain('TELEGRAM_CHAT_ID')
  })
})
