// status.json: to S3 behind CloudFront in Lambda, or to a local file that Vite serves.

export {
  createFilePublisher,
  createS3Publisher,
  STATUS_CACHE_CONTROL,
  STATUS_CONTENT_TYPE,
  type Publisher,
  type S3PublisherDeps,
} from './publish.ts'
