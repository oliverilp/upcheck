import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FilePublisher } from './file-publisher.ts'
import { S3Publisher } from './s3-publisher.ts'

describe('FilePublisher', () => {
  let dir = ''
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('replaces the file atomically, creating its folder', async () => {
    dir = await mkdtemp(join(tmpdir(), 'upcheck-publish-'))
    const path = join(dir, 'public', 'status.json')
    const publisher = new FilePublisher(path)
    for (const body of ['{"v":1}', '{"v":2}']) {
      await publisher.publish(body)
      expect(await readFile(path, 'utf8')).toBe(body)
    }
    expect(await readdir(join(dir, 'public'))).toEqual(['status.json']) // no temporary files left
    expect((await stat(path)).mode & 0o777).toBe(0o644)
  })
})

describe('S3Publisher', () => {
  it('puts status.json with its headers', async () => {
    const send = vi.fn().mockResolvedValue({})
    await new S3Publisher({ send } as unknown as S3Client, 'site', 'status.json').publish('{}')
    const command = send.mock.calls[0]?.[0] as PutObjectCommand
    expect(command).toBeInstanceOf(PutObjectCommand)
    expect(command.input).toEqual({
      Bucket: 'site',
      Key: 'status.json',
      Body: '{}',
      ContentType: 'application/json',
      CacheControl: 'public, max-age=30',
    })

    send.mockRejectedValue(new Error('AccessDenied'))
    await expect(
      new S3Publisher({ send } as unknown as S3Client, 'site', 'status.json').publish('{}'),
    ).rejects.toThrow('put s3://site/status.json: AccessDenied')
  })
})
