import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PutObjectCommandInput } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'

import { createFilePublisher, createS3Publisher } from './index.ts'

describe('the file publisher', () => {
  it('replaces status.json atomically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upcheck-publish-'))
    const path = join(dir, 'public', 'status.json')
    const publisher = createFilePublisher(path)
    for (const body of ['{"v":1}', '{"v":2}']) {
      await publisher.publish(body)
      expect(await readFile(path, 'utf8')).toBe(body)
    }
    expect(await readdir(join(dir, 'public'))).toEqual(['status.json']) // no temp files left
    expect((await stat(path)).mode & 0o777).toBe(0o644)
  })
})

describe('the S3 publisher', () => {
  it('sets the headers and reports S3 errors', async () => {
    const calls: PutObjectCommandInput[] = []
    const failure = { error: undefined as Error | undefined }
    const publisher = createS3Publisher({
      putObject: (input) => {
        calls.push(input)
        return failure.error ? Promise.reject(failure.error) : Promise.resolve({})
      },
      bucket: 'site',
      key: 'status.json',
    })
    await publisher.publish('{}')
    expect(calls).toEqual([
      {
        Bucket: 'site',
        Key: 'status.json',
        Body: '{}',
        ContentType: 'application/json',
        CacheControl: 'public, max-age=30',
      },
    ])

    failure.error = new Error('denied')
    await expect(publisher.publish('{}')).rejects.toThrow('put s3://site/status.json: denied')
  })
})
