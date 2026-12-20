import { Controller, Get, Header, Query } from '@nestjs/common'
import type { DailyResponse } from '@upcheck/contract'
import { ZodSerializerDto } from 'nestjs-zod'

import { CacheControl } from '../json-reply.ts'
import { DailyQueryDto } from './daily-query.dto.ts'
import { DailyResponseDto } from './daily-response.dto.ts'
import { DailyService } from './daily.service.ts'

@Controller('api/daily')
export class DailyController {
  constructor(private readonly daily: DailyService) {}

  @Get()
  @Header('Cache-Control', CacheControl.daily)
  @ZodSerializerDto(DailyResponseDto)
  get(@Query() query: DailyQueryDto): Promise<DailyResponse> {
    return this.daily.daily(query.days)
  }
}
