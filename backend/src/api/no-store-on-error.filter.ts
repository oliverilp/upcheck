import { type ArgumentsHost, Catch } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import type { FastifyReply } from 'fastify'

/**
 * Nest's default error handling (the `{ statusCode, message }` body; unexpected errors logged and
 * answered with a plain 500), plus `Cache-Control: no-store`, so the CDN never caches an error.
 * Routes set their success Cache-Control with @Header, which Nest applies before the handler runs.
 */
@Catch()
export class NoStoreOnErrorFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<FastifyReply>().header('cache-control', 'no-store')
    super.catch(exception, host)
  }
}
