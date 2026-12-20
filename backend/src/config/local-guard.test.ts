import { describe, expect, it } from 'vitest'

import { Environment } from './environment.ts'
import { requireLocalDynamoDb } from './local-guard.ts'
import { RemoteAwsError } from './remote-aws.error.ts'

describe('requireLocalDynamoDb', () => {
  it.each([
    ['', false, true],
    ['http://localhost:8000', false, false],
    ['http://127.0.0.1:8000', false, false],
    ['http://[::1]:8000', false, false],
    ['https://dynamodb.eu-north-1.amazonaws.com', false, true],
    ['https://dynamodb.eu-north-1.amazonaws.com', true, false],
    ['', true, false],
  ])('url %j, allowRemote %s → refuses: %s', (url, allowRemote, refuses) => {
    const env = new Environment({ AWS_ENDPOINT_URL_DYNAMODB: url })
    const guard = () => requireLocalDynamoDb(env, allowRemote)
    if (refuses) {
      expect(guard).toThrow(RemoteAwsError)
    } else {
      expect(guard).not.toThrow()
    }
  })
})

describe('Environment', () => {
  it('detects Lambda', () => {
    expect(new Environment({ AWS_LAMBDA_RUNTIME_API: '' }).isLambda).toBe(false)
    expect(new Environment({ AWS_LAMBDA_RUNTIME_API: '127.0.0.1:9001' }).isLambda).toBe(true)
  })

  it('applies the defaults of the Go backend', () => {
    const empty = new Environment({ UPCHECK_TABLE: '' })
    expect(empty.tableName).toBe('upcheck')
    expect(empty.statusKey).toBe('status.json')
    expect(empty.ssmPrefix).toBe('/upcheck/')
    expect(empty.apiAddr).toBe(':8080')
    expect(empty.statusFile).toBe('../web/public/status.json')
    expect(new Environment({ UPCHECK_TABLE: 'other' }).tableName).toBe('other')
  })
})
