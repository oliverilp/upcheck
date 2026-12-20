import { HttpException, HttpStatus } from '@nestjs/common'

import { ENDPOINT_ID_PATTERN } from '../config/config.schema.ts'

/** The error codes of ApiErrorBody. */
export const ApiErrorCode = {
  invalidParameter: 'invalid_parameter',
  endpointNotFound: 'endpoint_not_found',
  notFound: 'not_found',
  methodNotAllowed: 'method_not_allowed',
  internal: 'internal_error',
} as const
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode]

/** An API error with its code and public message; ApiExceptionFilter writes it as ApiErrorBody. */
export class ApiException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message, status)
  }

  static invalidParameter(message: string): ApiException {
    return new ApiException(HttpStatus.BAD_REQUEST, ApiErrorCode.invalidParameter, message)
  }

  /** The message echoes the id only when it looks like one, never arbitrary input. */
  static endpointNotFound(id: string): ApiException {
    const message = ENDPOINT_ID_PATTERN.test(id)
      ? `unknown endpoint ${JSON.stringify(id)}`
      : 'unknown endpoint'
    return new ApiException(HttpStatus.NOT_FOUND, ApiErrorCode.endpointNotFound, message)
  }

  static notFound(): ApiException {
    return new ApiException(HttpStatus.NOT_FOUND, ApiErrorCode.notFound, 'no such API route')
  }

  static methodNotAllowed(): ApiException {
    return new ApiException(
      HttpStatus.METHOD_NOT_ALLOWED,
      ApiErrorCode.methodNotAllowed,
      'only GET and HEAD are allowed',
    )
  }

  static internal(): ApiException {
    return new ApiException(
      HttpStatus.INTERNAL_SERVER_ERROR,
      ApiErrorCode.internal,
      'internal error',
    )
  }
}
