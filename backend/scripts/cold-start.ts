// Local cold start of the Lambda bundles: in a fresh Node process, import the bundle (the
// Lambda init phase) and finish the first invocation against DynamoDB Local. Repeats in
// new processes and prints the median.
//
//   task db:up && task be:build && node scripts/cold-start.ts [runs]
//
// A throwaway local stand-in for S3 and SSM takes the checker's status.json and serves it
// config.yaml (UPCHECK_CONFIG_FILE) as the config parameter. Numbers from a laptop are only
// indicative of Lambda's arm64 cold starts.

import { spawnSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const [mode = 'all', runsArg = '5'] = process.argv.slice(2)

if (mode === 'api' || mode === 'checker') {
  console.log(JSON.stringify(await measure(mode)))
} else {
  process.loadEnvFile('../.env')
  const runs = Number(mode === 'all' ? runsArg : mode)
  for (const fn of ['api', 'checker'] as const) {
    const bundle = `dist/${fn}/index.mjs`
    const results = Array.from({ length: runs }, () => {
      const child = spawnSync(process.execPath, [process.argv[1] ?? '', fn], {
        env: {
          ...process.env,
          UPCHECK_BUCKET: 'cold-start',
          UPCHECK_CONFIG_PARAMETER: '/cold-start/config',
          POWERTOOLS_LOG_LEVEL: 'ERROR',
        },
        encoding: 'utf8',
      })
      const last = child.stdout.trim().split('\n').at(-1) ?? ''
      if (child.status !== 0 || !last.startsWith('{'))
        throw new Error(`${fn}: ${child.stderr || child.stdout}`)
      return JSON.parse(last) as { initMs: number; invokeMs: number }
    })
    const median = (values: number[]) =>
      values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
    const initMs = median(results.map((r) => r.initMs))
    const invokeMs = median(results.map((r) => r.invokeMs))
    const kb = (await stat(bundle)).size / 1024
    console.log(
      `${fn.padEnd(8)} ${kb.toFixed(0).padStart(5)} KiB   init ${initMs.toFixed(0)} ms   first invocation ${invokeMs.toFixed(0)} ms   total ${(initMs + invokeMs).toFixed(0)} ms   (median of ${runs})`,
    )
  }
}

/** One cold start in this process. */
async function measure(fn: 'api' | 'checker'): Promise<{ initMs: number; invokeMs: number }> {
  // A stand-in for S3 (accepts status.json) and SSM (config.yaml, dummy notifier secrets).
  const configYaml = await readFile(process.env.UPCHECK_CONFIG_FILE ?? 'config.yaml', 'utf8')
  const stub = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const target = req.headers['x-amz-target']
      const input = target ? (JSON.parse(Buffer.concat(chunks).toString()) as SsmInput) : {}
      const body =
        target === 'AmazonSSM.GetParameter'
          ? { Parameter: { Name: input.Name, Type: 'String', Value: configYaml } }
          : target === 'AmazonSSM.GetParameters'
            ? { Parameters: (input.Names ?? []).map((Name) => ({ Name, Value: 'x' })) }
            : undefined
      if (body === undefined) res.writeHead(200).end()
      else
        res
          .writeHead(200, { 'content-type': 'application/x-amz-json-1.1' })
          .end(JSON.stringify(body))
    })
  })
  await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve))
  const address = stub.address()
  const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  process.env.AWS_ENDPOINT_URL_S3 = url
  process.env.AWS_ENDPOINT_URL_SSM = url
  const begin = performance.now()
  const module = (await import(pathToFileURL(`dist/${fn}/index.mjs`).href)) as {
    handler: (...args: unknown[]) => Promise<unknown>
  }
  const imported = performance.now()
  const context = { getRemainingTimeInMillis: () => 60_000 }
  if (fn === 'api') {
    const response = (await module.handler(
      {
        version: '2.0',
        rawPath: '/api/daily',
        rawQueryString: 'days=90',
        headers: { host: 'localhost' },
        requestContext: { http: { method: 'GET', path: '/api/daily', sourceIp: '127.0.0.1' } },
        isBase64Encoded: false,
      },
      context,
    )) as { body?: string }
    if (!response.body?.startsWith('{"endpoints":')) throw new Error('unexpected API answer')
  } else {
    await module.handler({}, context)
  }
  const result = { initMs: imported - begin, invokeMs: performance.now() - imported }
  stub.close()
  return result
}

type SsmInput = { Name?: string; Names?: string[] }
