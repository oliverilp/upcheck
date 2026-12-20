import { Controller, Get, Header, Query } from '@nestjs/common'
import type { DailyResponse } from '@upcheck/contract'

import { DailyQueryDto } from './daily-query.dto.ts'
import { DailyService } from './daily.service.ts'

@Controller('api/daily')
export class DailyController {
  constructor(private readonly daily: DailyService) {}

  @Get()
  @Header('Cache-Control', 'public, s-maxage=3600')
  get(@Query() query: DailyQueryDto): Promise<DailyResponse> {
    return this.daily.daily(query.days)
  }
}
