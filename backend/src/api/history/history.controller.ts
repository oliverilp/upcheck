import { Controller, Get, Header, Query } from '@nestjs/common'
import type { HistoryResponse } from '@upcheck/contract'
import { ZodSerializerDto } from 'nestjs-zod'

import { CacheControl } from '../json-reply.ts'
import { KnownEndpointPipe } from '../known-endpoint.pipe.ts'
import { HistoryQueryDto } from './history-query.dto.ts'
import { HistoryResponseDto } from './history-response.dto.ts'
import { HistoryService } from './history.service.ts'

@Controller('api/history')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get()
  @Header('Cache-Control', CacheControl.history)
  @ZodSerializerDto(HistoryResponseDto)
  get(@Query(KnownEndpointPipe) query: HistoryQueryDto): Promise<HistoryResponse> {
    return this.history.history(query.ep, query.range)
  }
}
