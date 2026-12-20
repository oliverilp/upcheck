import { describe, expect, it } from 'vitest'

import {
  envOr,
  isLocalUrl,
  parseListenAddr,
  RemoteAwsError,
  requireEnv,
  requireLocalDynamoDB,
} from './index.ts'

describe('requireEnv', () => {
  it('returns the value or names what is missing', () => {
    expect(requireEnv({ UPCHECK_BUCKET: 'site' }, 'UPCHECK_BUCKET')).toBe('site')
    expect(() => requireEnv({}, 'UPCHECK_BUCKET')).toThrow('UPCHECK_BUCKET is not set')
    expect(() => requireEnv({ UPCHECK_BUCKET: '' }, 'UPCHECK_BUCKET')).toThrow('is not set')
  })
})

describe('requireLocalDynamoDB', () => {
  it.each([
    ['', false, true],
    ['http://localhost:8000', false, false],
    ['http://127.0.0.1:8000', false, false],
    ['http://[::1]:8000', false, false],
    ['http://host.docker.internal:8000', false, false],
    ['https://dynamodb.eu-north-1.amazonaws.com', false, true],
    ['https://dynamodb.eu-north-1.amazonaws.com', true, false],
    ['not a url', false, true],
    ['', true, false],
  ])('%j with allowRemote %s refuses: %s', (url, allowRemote, refuses) => {
    const check = () => {
      requireLocalDynamoDB({ AWS_ENDPOINT_URL_DYNAMODB: url }, allowRemote)
    }
    if (refuses) expect(check).toThrow(RemoteAwsError)
    else expect(check).not.toThrow()
  })

  it('explains what to do', () => {
    expect(() => {
      requireLocalDynamoDB({}, false)
    }).toThrow(
      'refusing to use real AWS from a local run: AWS_ENDPOINT_URL_DYNAMODB is not set (copy .env.example to .env, run through `task`, or pass --allow-remote-aws)',
    )
    expect(isLocalUrl('http://localhost.example.com')).toBe(false)
  })
})

describe('envOr', () => {
  it('falls back when unset or empty', () => {
    expect(envOr({}, 'UPCHECK_TABLE', 'upcheck')).toBe('upcheck')
    expect(envOr({ UPCHECK_TABLE: '' }, 'UPCHECK_TABLE', 'upcheck')).toBe('upcheck')
    expect(envOr({ UPCHECK_TABLE: 'other' }, 'UPCHECK_TABLE', 'upcheck')).toBe('other')
  })
})

describe('parseListenAddr', () => {
  it('reads host:port addresses', () => {
    expect(parseListenAddr(':8080')).toEqual({ hostname: undefined, port: 8080 })
    expect(parseListenAddr('127.0.0.1:8082')).toEqual({ hostname: '127.0.0.1', port: 8082 })
    expect(parseListenAddr('[::1]:8082')).toEqual({ hostname: '::1', port: 8082 })
    expect(() => parseListenAddr('8080')).toThrow('UPCHECK_API_ADDR=8080')
  })
})
