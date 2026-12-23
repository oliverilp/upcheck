// Tests for the CloudFront Functions. Run with: node --test deploy/terraform/modules/upcheck/functions/
// CloudFront Functions are plain scripts with a global handler, not modules, so each file is
// evaluated in a function scope and its handler returned.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const load = (name) =>
  new Function(`${readFileSync(new URL(name, import.meta.url), 'utf8')}\nreturn handler`)()

const spaRewrite = load('spa-rewrite.js')
const apiRequest = load('api-request.js')

test('spa-rewrite sends routes to index.html and leaves files alone', () => {
  const cases = {
    '/': '/index.html',
    '/incidents': '/index.html',
    '/endpoints/web': '/index.html',
    '/status.json': '/status.json',
    '/favicon.svg': '/favicon.svg',
    '/assets/index-abc123.js': '/assets/index-abc123.js',
  }
  for (const [uri, want] of Object.entries(cases)) {
    assert.equal(spaRewrite({ request: { uri } }).uri, want, uri)
  }
})

test('api-request keeps only the API parameters, sorted and single-valued', () => {
  const request = apiRequest({
    request: {
      uri: '/api/history',
      querystring: {
        range: { value: '7d' },
        utm_source: { value: 'x' },
        ep: { value: 'web', multiValue: [{ value: 'web' }, { value: 'api' }] },
        cachebust: { value: '123' },
      },
      cookies: { session: { value: 's' } },
      headers: {
        accept: { value: '*/*' },
        origin: { value: 'https://elsewhere.example' },
        'x-http-method-override': { value: 'POST' },
        'x-http-method': { value: 'POST' },
        'x-method-override': { value: 'POST' },
      },
    },
  })
  assert.deepEqual(Object.keys(request.querystring), ['ep', 'range'])
  assert.deepEqual(request.querystring.ep, { value: 'web' })
  assert.deepEqual(request.cookies, {})
  assert.deepEqual(Object.keys(request.headers), ['accept'])
})

test('api-request passes days and limit', () => {
  const request = apiRequest({
    request: {
      uri: '/api/incidents',
      querystring: { limit: { value: '20' }, days: { value: '90' } },
      cookies: {},
      headers: {},
    },
  })
  assert.deepEqual(request.querystring, { days: { value: '90' }, limit: { value: '20' } })
})

test('no for...of: cloudfront-js-2.0 rejects it, Node does not', () => {
  for (const name of ['spa-rewrite.js', 'api-request.js']) {
    const code = readFileSync(new URL(name, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /\bfor\s*\([^;)]*\sof\s/, name)
  }
})
