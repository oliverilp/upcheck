import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'

import { wrapError } from '../common/errors.ts'
import { type Publisher, STATUS_CACHE_CONTROL, STATUS_CONTENT_TYPE } from './publisher.ts'

/** Overwrites status.json in the site bucket, behind CloudFront. */
export class S3Publisher implements Publisher {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
    private readonly key: string,
  ) {}

  async publish(statusJson: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: this.key,
          Body: statusJson,
          ContentType: STATUS_CONTENT_TYPE,
          CacheControl: STATUS_CACHE_CONTROL,
        }),
        { abortSignal: signal },
      )
    } catch (error) {
      throw wrapError(`put s3://${this.bucket}/${this.key}`, error)
    }
  }
}
