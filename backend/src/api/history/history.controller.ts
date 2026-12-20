import { Controller, Get, Header, Query } from '@nestjs/common'
import type { HistoryResponse } from '@upcheck/contract'

import { HistoryQueryDto } from './history-query.dto.ts'
import { HistoryService } from './history.service.ts'

@Controller('api/history')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get()
  @Header('Cache-Control', 'public, s-maxage=60')
  get(@Query() query: HistoryQueryDto): Promise<HistoryResponse> {
    return this.history.history(query.ep, query.range)
  }
}
