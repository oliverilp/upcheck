import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import type { ApiErrorBody } from '@upcheck/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ZodValidationException } from 'nestjs-zod'
import type { ZodError } from 'zod'

import { errorMessage } from '../common/errors.ts'
import { ApiErrorCode, ApiException } from './api.exception.ts'
import { CacheControl, sendJson } from './json-reply.ts'

/**
 * Writes every error as ApiErrorBody with Cache-Control: no-store, like the Go backend:
 * - ApiException as it is
 * - a query DTO's validation error as 400 invalid_parameter, with the first issue's message
 * - an unknown route as 404 not_found, or 405 (Allow: GET, HEAD) when only the method is wrong
 * - anything else as 500 internal_error, logged but never shown
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name)

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const request = http.getRequest<FastifyRequest>()
    const reply = http.getResponse<FastifyReply>()
    const error = this.toApiException(exception, request)
    if (error.code === ApiErrorCode.methodNotAllowed) {
      reply.header('allow', 'GET, HEAD')
    }
    const body: ApiErrorBody = { error: { code: error.code, message: error.message } }
    sendJson(reply, error.getStatus(), CacheControl.error, body)
  }

  private toApiException(exception: unknown, request: FastifyRequest): ApiException {
    if (exception instanceof ApiException) {
      return exception
    }
    if (exception instanceof ZodValidationException) {
      // nestjs-zod types it as unknown, since it supports zod 3 and 4.
      const [issue] = (exception.getZodError() as ZodError).issues
      return ApiException.invalidParameter(issue?.message ?? 'invalid parameter')
    }
    if (exception instanceof NotFoundException) {
      // Nest's handler for unmatched routes. A path that has a GET route was asked with another method.
      const path = request.url.split('?', 1)[0] ?? ''
      const fastify = this.adapterHost.httpAdapter.getInstance<FastifyInstance>()
      return fastify.hasRoute({ method: 'GET', url: path })
        ? ApiException.methodNotAllowed()
        : ApiException.notFound()
    }
    this.logger.error('request failed', {
      path: request.url.split('?', 1)[0],
      error: errorMessage(exception),
      ...(exception instanceof Error && exception.stack ? { stack: exception.stack } : {}),
    })
    return ApiException.internal()
  }
}
