import { Controller, Get, Header, Query } from '@nestjs/common'
import type { IncidentsResponse } from '@upcheck/contract'
import { ZodSerializerDto } from 'nestjs-zod'

import { CacheControl } from '../json-reply.ts'
import { KnownEndpointPipe } from '../known-endpoint.pipe.ts'
import { IncidentsQueryDto } from './incidents-query.dto.ts'
import { IncidentsResponseDto } from './incidents-response.dto.ts'
import { IncidentsService } from './incidents.service.ts'

@Controller('api/incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @Header('Cache-Control', CacheControl.incidents)
  @ZodSerializerDto(IncidentsResponseDto)
  get(@Query(KnownEndpointPipe) query: IncidentsQueryDto): Promise<IncidentsResponse> {
    return this.incidents.incidents(query.ep, query.limit)
  }
}
