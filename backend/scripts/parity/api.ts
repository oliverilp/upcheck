// API parity: sends the same requests to the Go API and the TypeScript API (both reading
// the same table) and reports every difference in status, headers or body.
//
//   node scripts/parity/api.ts http://localhost:8182 http://localhost:8082

import { request } from 'node:http'

const [goBase = 'http://localhost:8182', tsBase = 'http://localhost:8082'] = process.argv.slice(2)

/** Headers that differ per response or per server, not per API behaviour. */
const IGNORED_HEADERS = new Set(['date', 'connection', 'keep-alive', 'transfer-encoding'])

const ids = ['example', 'iana', 'local-demo']
const routes = ['/api/history', '/api/daily', '/api/incidents']

const requests: [method: string, path: string][] = [
  // Normal
  ...ids.flatMap((id) =>
    ['24h', '7d', '30d', '1y'].map((r): [string, string] => [
      'GET',
      `/api/history?ep=${id}&range=${r}`,
    ]),
  ),
  ['GET', '/api/history?range=7d&ep=iana&extra=1'],
  ['GET', '/api/daily'],
  ...['1', '7', '30', '89', '90', '0001', '0090'].map((d): [string, string] => [
    'GET',
    `/api/daily?days=${d}`,
  ]),
  ['GET', '/api/incidents'],
  ...['1', '5', '20', '100'].map((l): [string, string] => ['GET', `/api/incidents?limit=${l}`]),
  ...ids.map((id): [string, string] => ['GET', `/api/incidents?ep=${id}`]),
  ['GET', '/api/incidents?ep=example&limit=2'],
  // Edge and error
  ['GET', '/api/history'],
  ['GET', '/api/history?range=24h'],
  ['GET', '/api/history?ep=&range=24h'],
  ['GET', '/api/history?ep=example'],
  ['GET', '/api/history?ep=example&range='],
  ['GET', '/api/history?ep=example&range=2d'],
  ['GET', '/api/history?ep=example&range=24H'],
  ['GET', '/api/history?ep=nope&range=2d'],
  ['GET', '/api/history?ep=nope&range=24h'],
  ['GET', '/api/history?ep=Example&range=24h'],
  ['GET', '/api/history?ep=%3Cscript%3E&range=24h'],
  ['GET', '/api/history?ep=a%22b&range=24h'],
  ['GET', '/api/history?ep=%E2%9C%93&range=24h'],
  ['GET', '/api/history?ep=example&range=24h&ep=iana'],
  ['GET', '/api/history?ep=iana&ep=example&range=24h'],
  ['GET', '/api/history?ep=example+&range=24h'],
  ...[
    'abc',
    '0',
    '91',
    '%2B5',
    '-1',
    '',
    '1.5',
    '99999999999999999999',
    '1e2',
    '%201',
    '00000',
    '12345',
    '0x10',
  ].map((d): [string, string] => ['GET', `/api/daily?days=${d}`]),
  ['GET', '/api/daily?days'],
  ['GET', '/api/daily?days=2&days=abc'],
  ['GET', '/api/daily?days=abc&days=2'],
  ['GET', '/api/daily?DAYS=abc'],
  ['GET', '/api/incidents?limit=0'],
  ['GET', '/api/incidents?limit=101'],
  ['GET', '/api/incidents?limit=abc'],
  ['GET', '/api/incidents?limit='],
  ['GET', '/api/incidents?ep=nope'],
  ['GET', '/api/incidents?ep='],
  ['GET', '/api/incidents?ep'],
  ['GET', '/api/incidents?ep=%3Cb%3E'],
  ['GET', '/api/incidents?ep=nope&limit=0'],
  ['GET', '/api/incidents?limit=0&ep=nope'],
  ['GET', '/api/daily?days=%31'],
  ['GET', '/api/daily?days=%zz'],
  ['GET', '/api/daily?days=3;x=1'],
  ['GET', '/api/daily?x=1;days=abc'],
  ['GET', '/api/history?ep=%zz&range=24h'],
  ['GET', '/api/history?ep=%FF&range=24h'],
  ['GET', '/api/daily?days=3#frag'],
  // Not found
  ['GET', '//api/daily'],
  ['GET', '/api//daily'],
  ['GET', '/api/./daily'],
  ['GET', '/api/x/../daily'],
  ['GET', '/api/daily/'],
  ['GET', '/%61pi/daily'],
  ['GET', '/'],
  ['GET', '/api'],
  ['GET', '/api/'],
  ['GET', '/api/x'],
  ['GET', '/api/history/'],
  ['GET', '/api/history/extra'],
  ['GET', '/API/daily'],
  ['GET', '/status.json'],
  ['GET', '/api/daily.json'],
  // Methods
  ...routes.flatMap((r) =>
    ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'].map((m): [string, string] => [m, r]),
  ),
  ['POST', '/api/daily?days=abc'],
  ['POST', '/api/nope'],
  ['DELETE', '/'],
  // HEAD
  ...routes.map((r): [string, string] => ['HEAD', r]),
  ['HEAD', '/api/history?ep=example&range=7d'],
  ['HEAD', '/api/daily?days=abc'],
  ['HEAD', '/api/nope'],
]

/**
 * Accepted differences, all for URLs no browser or the web app sends:
 * - Go's url.ParseQuery drops a pair with a bad %-escape or a ";" and uses the default;
 *   Hono keeps the raw text, so the value is invalid (400) or an unknown endpoint (404).
 * - A "#fragment" sent to the server is part of the query in Go and dropped by Hono.
 * - Go's ServeMux answers unclean paths ("//", "/./", "/../") with a 307 to the clean path;
 *   node-server resolves dot segments itself (200) and Hono has no route for "//" (404).
 */
const knownDifferences: [string, string][] = [
  ['GET', '/api/daily?days=%zz'],
  ['GET', '/api/daily?days=3;x=1'],
  ['GET', '/api/history?ep=%zz&range=24h'],
  ['GET', '/api/daily?days=3#frag'],
  ['GET', '//api/daily'],
  ['GET', '/api//daily'],
  ['GET', '/api/./daily'],
  ['GET', '/api/x/../daily'],
]

type Captured = { status: number; headers: Record<string, string>; body: string }

function send(base: string, method: string, path: string): Promise<Captured> {
  const url = new URL(base)
  return new Promise((resolve, reject) => {
    const req = request(
      { host: url.hostname, port: url.port, method, path, headers: { connection: 'close' } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const headers: Record<string, string> = {}
          for (const [name, value] of Object.entries(res.headers)) {
            if (!IGNORED_HEADERS.has(name)) headers[name] = String(value)
          }
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString() })
        })
      },
    )
    req.on('error', reject)
    req.end(method === 'POST' || method === 'PUT' || method === 'PATCH' ? '{}' : undefined)
  })
}

const unexpected: string[] = []
for (const [method, path] of requests) {
  const [go, ts] = await Promise.all([send(goBase, method, path), send(tsBase, method, path)])
  const problems: string[] = []
  if (go.status !== ts.status) problems.push(`status ${go.status} vs ${ts.status}`)
  for (const name of new Set([...Object.keys(go.headers), ...Object.keys(ts.headers)])) {
    if (go.headers[name] !== ts.headers[name]) {
      problems.push(
        `header ${name}: ${JSON.stringify(go.headers[name])} vs ${JSON.stringify(ts.headers[name])}`,
      )
    }
  }
  if (go.body !== ts.body)
    problems.push(`body\n    go: ${go.body.slice(0, 300)}\n    ts: ${ts.body.slice(0, 300)}`)
  const known = knownDifferences.some(([m, p]) => m === method && p === path)
  if (problems.length > 0) {
    if (!known) unexpected.push(`${method} ${path}`)
    console.log(`${known ? 'KNOWN' : 'DIFF '} ${method} ${path}\n  ${problems.join('\n  ')}`)
  } else {
    console.log(`same  ${method} ${path} -> ${go.status} (${go.body.length} bytes)`)
  }
}
console.log(
  `\n${requests.length} requests, ${knownDifferences.length} known differences, ${unexpected.length} unexpected`,
)
process.exitCode = unexpected.length > 0 ? 1 : 0
