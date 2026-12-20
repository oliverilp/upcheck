import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

import type { PutObjectCommandInput } from '@aws-sdk/client-s3'

import { wrapError } from '../shared/index.ts'

/** Headers of status.json. Browsers and CloudFront may reuse it for 30 s; the checker rewrites it every minute. */
export const STATUS_CONTENT_TYPE = 'application/json'
export const STATUS_CACHE_CONTROL = 'public, max-age=30'

/** Replaces status.json. */
export type Publisher = {
  publish(statusJson: string, signal?: AbortSignal): Promise<void>
}

/**
 * Writes status.json to a local path (for Vite) atomically: a temp file, then a rename, so a
 * reader never sees half a file.
 */
export function createFilePublisher(path: string): Publisher {
  return {
    async publish(statusJson) {
      const dir = dirname(path)
      await mkdir(dir, { recursive: true }).catch((error: unknown) => {
        throw wrapError(`create ${dir}`, error)
      })
      const temp = join(dir, `.status-${randomBytes(6).toString('hex')}.json`)
      try {
        await writeFile(temp, statusJson).catch((error: unknown) => {
          throw wrapError(`write ${temp}`, error)
        })
        await chmod(temp, 0o644) // a public file
        await rename(temp, path).catch((error: unknown) => {
          throw wrapError(`replace ${path}`, error)
        })
      } finally {
        await rm(temp, { force: true }) // nothing to remove after the rename
      }
    },
  }
}

export type S3PublisherDeps = {
  /** S3's PutObject, e.g. `(input, signal) => s3.send(new PutObjectCommand(input), { abortSignal: signal })`. */
  putObject: (input: PutObjectCommandInput, signal?: AbortSignal) => Promise<unknown>
  bucket: string
  key: string
}

/** Overwrites status.json in the site bucket. */
export function createS3Publisher({ putObject, bucket, key }: S3PublisherDeps): Publisher {
  return {
    async publish(statusJson, signal) {
      await putObject(
        {
          Bucket: bucket,
          Key: key,
          Body: statusJson,
          ContentType: STATUS_CONTENT_TYPE,
          CacheControl: STATUS_CACHE_CONTROL,
        },
        signal,
      ).catch((error: unknown) => {
        throw wrapError(`put s3://${bucket}/${key}`, error)
      })
    },
  }
}
