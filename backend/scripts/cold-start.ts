// Local cold start of the Lambda bundles: in a fresh Node process, import the bundle (the
// Lambda init phase) and finish the first invocation against DynamoDB Local, through a
// fake Lambda runtime. Repeats in new processes and prints the median.
//
//   task db:up && task be:build && node scripts/cold-start.ts [runs]
//
// The checker's status.json goes to a throwaway local S3 stand-in. Numbers from a laptop
// are only indicative of Lambda's arm64 cold starts.

import { spawnSync } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Writable } from 'node:stream'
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
  // A stand-in for S3 that accepts the checker's status.json.
  const s3 = createServer((req, res) => {
    req.resume()
    req.on('end', () => res.writeHead(200).end())
  })
  await new Promise<void>((resolve) => s3.listen(0, '127.0.0.1', resolve))
  const address = s3.address()
  process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  Object.assign(globalThis, {
    awslambda: {
      streamifyResponse: (handler: unknown) => handler,
      HttpResponseStream: { from: (stream: Writable) => stream },
    },
  })
  const begin = performance.now()
  const module = (await import(pathToFileURL(`dist/${fn}/index.mjs`).href)) as {
    handler: (...args: unknown[]) => Promise<unknown>
  }
  const imported = performance.now()
  const context = { getRemainingTimeInMillis: () => 60_000 }
  if (fn === 'api') {
    const body: Buffer[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        body.push(chunk)
        done()
      },
    })
    await module.handler(
      {
        version: '2.0',
        rawPath: '/api/daily',
        rawQueryString: 'days=90',
        headers: { host: 'localhost' },
        requestContext: { http: { method: 'GET', path: '/api/daily', sourceIp: '127.0.0.1' } },
        isBase64Encoded: false,
      },
      stream,
      context,
    )
    if (!Buffer.concat(body).toString().startsWith('{"endpoints":'))
      throw new Error('unexpected API answer')
  } else {
    await module.handler({}, context)
  }
  const result = { initMs: imported - begin, invokeMs: performance.now() - imported }
  s3.close()
  return result
}
