import { Controller, Get, Header, Query } from '@nestjs/common'
import type { IncidentsResponse } from '@upcheck/contract'

import { IncidentsQueryDto } from './incidents-query.dto.ts'
import { IncidentsService } from './incidents.service.ts'

@Controller('api/incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @Header('Cache-Control', 'public, s-maxage=60')
  get(@Query() query: IncidentsQueryDto): Promise<IncidentsResponse> {
    return this.incidents.incidents(query.ep, query.limit)
  }
}
