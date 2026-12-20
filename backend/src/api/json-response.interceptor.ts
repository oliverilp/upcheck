import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { type Observable, map } from 'rxjs'

import { jsonBody } from './json-reply.ts'

/**
 * Turns what a controller returns into the response body: JSON with the API's headers. It is the
 * outermost interceptor, so it encodes what ZodSerializerInterceptor checked against the contract.
 */
@Injectable()
export class JsonResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<Buffer> {
    const reply = context.switchToHttp().getResponse<FastifyReply>()
    return next.handle().pipe(map((body: unknown) => jsonBody(reply, body)))
  }
}
