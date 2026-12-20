import { Injectable, type PipeTransform } from '@nestjs/common'

import { AppConfig } from '../config/app-config.ts'
import { ApiException } from './api.exception.ts'

/**
 * Checks a validated query's `ep` against config.yaml: an endpoint that isn't configured is a 404
 * endpoint_not_found. Runs after the query DTO's validation, so a bad range is reported first.
 */
@Injectable()
export class KnownEndpointPipe implements PipeTransform<{ ep?: string }> {
  constructor(private readonly config: AppConfig) {}

  transform<T extends { ep?: string }>(query: T): T {
    if (query.ep !== undefined && !this.config.endpoint(query.ep)) {
      throw ApiException.endpointNotFound(query.ep)
    }
    return query
  }
}
