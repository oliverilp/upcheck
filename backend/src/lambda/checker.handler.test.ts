import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { beforeEach, expect, it, vi } from 'vitest'

import { CheckerService } from '../checker/checker.service.ts'
import type { RunReport } from '../checker/run-report.ts'
import { LogNotifier } from '../notify/log-notifier.ts'
import { NotifierSetup } from '../notify/notifier-setup.ts'
import { createCheckerHandler } from './checker.handler.ts'

const logged = vi.fn()
beforeEach(() => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(logged)
})

/** A checker context whose runs report `runError`, set up with `setupError`. */
function checkerHandler(setupError?: Error, runError?: Error) {
  const report: RunReport = {
    at: new Date(),
    snapshot: null,
    transitions: [],
    retired: [],
    error: runError,
  }
  const run = vi.fn(() => Promise.resolve(report))
  const createApp = vi.fn(() =>
    Test.createTestingModule({
      providers: [
        { provide: CheckerService, useValue: { run } },
        { provide: NotifierSetup, useValue: new NotifierSetup(new LogNotifier(), setupError) },
      ],
    }).compile(),
  )
  return { handler: createCheckerHandler(createApp), run, createApp }
}

it('creates the context once and runs the checker on every invocation', async () => {
  const { handler, run, createApp } = checkerHandler()
  await handler()
  await handler()
  expect(createApp).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledTimes(2)
})

it('fails every invocation while the notifier setup is broken, but still runs the checks', async () => {
  const { handler, run } = checkerHandler(
    new Error('notifier setup: secret is not set: /upcheck/telegram-bot-token'),
  )
  await expect(handler()).rejects.toThrow('notifier setup: secret is not set')
  await expect(handler()).rejects.toThrow('notifier setup')
  expect(run).toHaveBeenCalledTimes(2)
})

it('joins a failed setup with the errors of the run', async () => {
  const { handler } = checkerHandler(
    new Error('notifier setup: x'),
    new Error('publish status.json: y'),
  )
  await expect(handler()).rejects.toThrow('notifier setup: x\npublish status.json: y')
})

it('tries to create the context again after it failed', async () => {
  const createApp = vi
    .fn<() => Promise<never>>()
    .mockRejectedValueOnce(new Error('cold start failed'))
    .mockRejectedValueOnce(new Error('cold start failed again'))
  const handler = createCheckerHandler(createApp)
  await expect(handler()).rejects.toThrow('cold start failed')
  await expect(handler()).rejects.toThrow('cold start failed again')
  expect(createApp).toHaveBeenCalledTimes(2)
})

it('logs why an invocation failed', async () => {
  const { handler } = checkerHandler(undefined, new Error('publish status.json: y'))
  await expect(handler()).rejects.toThrow()
  expect(logged).toHaveBeenCalledWith('run failed', { error: 'publish status.json: y' })
})
