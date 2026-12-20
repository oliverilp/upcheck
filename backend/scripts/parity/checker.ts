// Checker parity: the Go checker and the TypeScript checker each get their own copy of the
// same seeded table, run once against a local test server while it is down and once while
// it is up, and their status.json, stored items and alerts are compared. Run times and
// latencies are normalised; everything else must match.
//
//   task db:up && node scripts/parity/checker.ts
//
// It builds both checkers with scripts/parity/config.yaml (swapping app/config.yaml and
// backend/config.yaml for the build and restoring them), so run it from backend/.

import { spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb'

import { parseConfig } from '../../src/config/index.ts'
import { generateHistory } from '../../src/dev/index.ts'
import { DAY, HOUR } from '../../src/shared/index.ts'
import { createDynamoStore, createTable, deleteTable } from '../../src/store/index.ts'

process.loadEnvFile('../.env')
const work = await mkdtemp(join(tmpdir(), 'upcheck-parity-'))
const parityYaml = await readFile('scripts/parity/config.yaml', 'utf8')
parseConfig(parityYaml) // fails early on a broken parity config

// 1. Build both checkers with the parity config.
const swapped = ['../app/config.yaml', 'config.yaml']
for (const path of swapped) {
  await copyFile(path, `${path}.parity-backup`).catch(() => undefined)
  await writeFile(path, parityYaml)
}
try {
  run('go', ['build', '-o', join(work, 'go-checker'), './cmd/checker'], '../app')
  run('npx', ['tsdown', '--logLevel', 'warn'], '.')
  await copyFile('dist/local/checker.mjs', join(work, 'ts-checker.mjs'))
} finally {
  for (const path of swapped) {
    await copyFile(`${path}.parity-backup`, path)
    await rm(`${path}.parity-backup`)
  }
  run('npx', ['tsdown', '--logLevel', 'warn'], '.')
}

// 2. One seed, loaded into two tables. "old" left the config: both checkers must retire
// it and close its ongoing incident.
const client = new DynamoDBClient({})
const now = Math.floor(Date.now() / 1000)
const seedConfig = parseConfig(
  `${parityYaml}\n  - {id: old, name: Old, group: Gone, url: "http://127.0.0.1:9313/"}\n`,
)
const bulk = generateHistory(seedConfig, now)
const old = bulk.states.find((s) => s.endpointId === 'old')
if (old) {
  Object.assign(old, {
    status: 'down',
    since: now - 3 * HOUR,
    streak: 180,
    streakSince: now - 3 * HOUR,
    lastOk: false,
  })
  bulk.incidents.push({
    endpointId: 'old',
    startedAt: now - 3 * HOUR,
    reason: 'Connection refused',
  })
}
const tables = { go: 'parity_go', ts: 'parity_ts' } as const
for (const table of Object.values(tables)) {
  await deleteTable(client, table)
  await createTable(client, table)
  await createDynamoStore({ client, table }).load(bulk)
}

// 3. The test server: down, then up.
const mode = { down: true }
const server = createServer((req, res) => {
  const down = mode.down
  if (req.url === '/health') res.writeHead(200).end(down ? 'service is down' : 'all healthy')
  else if (req.url === '/head') res.writeHead(down ? 500 : 204).end()
  else if (req.url === '/status') res.writeHead(down ? 503 : 200).end('status')
  else if (req.url === '/slow') setTimeout(() => res.writeHead(200).end('slow'), down ? 2000 : 0)
  else res.writeHead(404).end()
})
await new Promise<void>((resolve) => server.listen(9311, '127.0.0.1', resolve))

type Side = keyof typeof tables
type Snapshot = { status: string; items: unknown[]; alerts: unknown[]; at: number }
const snapshots: Record<Side, Snapshot[]> = { go: [], ts: [] }

for (const down of [true, false]) {
  mode.down = down
  const outputs = await Promise.all(
    (['go', 'ts'] as const).map((side) =>
      runChecker(
        side === 'go'
          ? [join(work, 'go-checker'), '--once']
          : ['node', join(work, 'ts-checker.mjs'), '--once'],
        {
          UPCHECK_TABLE: tables[side],
          UPCHECK_STATUS_FILE: join(work, `${side}-status.json`),
        },
      ),
    ),
  )
  for (const [i, side] of (['go', 'ts'] as const).entries()) {
    const status = await readFile(join(work, `${side}-status.json`), 'utf8')
    const parsed = JSON.parse(status) as { endpoints: { lastCheckedAt: string }[] }
    const at = Date.parse(parsed.endpoints[0]?.lastCheckedAt ?? '') / 1000
    snapshots[side].push({
      status,
      items: await scan(tables[side]),
      alerts: alertsOf(outputs[i] ?? ''),
      at,
    })
  }
  await sleep(1100) // the second run gets a later second
}
server.close()

// 4. Compare.
const differences: string[] = []
for (const run of [0, 1]) {
  const label = run === 0 ? 'down' : 'up'
  const [go, ts] = [snapshots.go[run], snapshots.ts[run]]
  if (!go || !ts) throw new Error('missing snapshot')
  const normalise = (side: Side, value: unknown) =>
    normaliseTimes(
      JSON.stringify(maskLatencies(value), null, 1),
      snapshots[side].map((s) => s.at),
    )
  compare(
    `${label}: status.json`,
    normalise('go', JSON.parse(go.status)),
    normalise('ts', JSON.parse(ts.status)),
  )
  compare(`${label}: status.json bytes (escaping, key order)`, shape(go.status), shape(ts.status))
  compare(`${label}: table items`, normalise('go', go.items), normalise('ts', ts.items))
  compare(`${label}: alerts`, normalise('go', go.alerts), normalise('ts', ts.alerts))
}
console.log(
  `\nwork dir: ${work}\n${differences.length === 0 ? 'no differences' : `differences: ${differences.join(', ')}`}`,
)
process.exitCode = differences.length === 0 ? 0 : 1

function compare(label: string, a: string, b: string): void {
  if (a === b) {
    console.log(`same  ${label}`)
    return
  }
  differences.push(label)
  console.log(`DIFF  ${label}`)
  const [la, lb] = [a.split('\n'), b.split('\n')]
  for (let i = 0, shown = 0; i < Math.max(la.length, lb.length) && shown < 20; i++) {
    if (la[i] !== lb[i]) {
      console.log(`  go: ${la[i] ?? ''}\n  ts: ${lb[i] ?? ''}`)
      shown++
    }
  }
}

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`)
}

function runChecker(
  [command = '', ...args]: string[],
  env: Record<string, string>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env } })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', reject)
    child.on('close', () => {
      resolve(Buffer.concat(chunks).toString())
    })
  })
}

async function scan(table: string): Promise<unknown[]> {
  const doc = DynamoDBDocumentClient.from(client)
  const items: Record<string, unknown>[] = []
  let start: Record<string, unknown> | undefined
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start }))
    items.push(...(page.Items ?? []))
    start = page.LastEvaluatedKey
  } while (start)
  const key = (item: Record<string, unknown>) => `${String(item.PK)} ${String(item.SK)}`
  return items.sort((a, b) => key(a).localeCompare(key(b))).map(sortKeys)
}

/** The alert log lines of either checker, as {endpointId, from, to, text}. */
function alertsOf(output: string): unknown[] {
  return output
    .split('\n')
    .flatMap((line) => {
      try {
        const entry = JSON.parse(line) as Record<string, unknown>
        if ((entry.msg ?? entry.message) !== 'alert') return []
        return [{ endpointId: entry.endpointId, from: entry.from, to: entry.to, text: entry.text }]
      } catch {
        return []
      }
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}

/** Latencies differ between any two runs: replaced by "~". generatedAt too. */
function maskLatencies(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskLatencies)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      ['latencyMs', 'lastLatencyMs', 'latencySumMs', 'generatedAt'].includes(k)
        ? '~'
        : maskLatencies(v),
    ]),
  )
}

/** Each run's time (and the times derived from it) in JSON text as T1, T2, T1+14d... */
function normaliseTimes(text: string, times: number[]): string {
  // The gap between a checker's own two runs: "Down for 3s" in its recovery alerts.
  const [first = 0, second = 0] = times
  const gap = `Down for ${second - first}s`
  return times.reduce(
    (out, t, i) => {
      const iso = new Date(t * 1000).toISOString()
      const replacements: [RegExp, string][] = [
        [new RegExp(`(?<!\\d)${t + 14 * DAY}(?!\\d)`, 'g'), `T${i + 1}+14d`],
        [new RegExp(`(?<!\\d)${t}(?!\\d)`, 'g'), `T${i + 1}`],
        [new RegExp(iso.replace('.000Z', 'Z'), 'g'), `T${i + 1}`],
        [new RegExp(`${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`, 'g'), `T${i + 1}`],
        [new RegExp(`${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`, 'g'), `T${i + 1}`],
      ]
      return replacements.reduce((text, [from, to]) => text.replace(from, to), out)
    },
    text.replaceAll(gap, 'Down for T2-T1'),
  )
}

/** The raw JSON with every value blanked: shows key order and escaping. */
function shape(json: string): string {
  return json.replace(/"(\d{4}-\d\d-\d\dT[^"]*)"/g, '"t"').replace(/\d+(\.\d+)?/g, '0')
}

function sortKeys(item: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
}
