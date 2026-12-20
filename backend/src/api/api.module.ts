import { Module } from '@nestjs/common'
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core'
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod'

import { ConfigModule } from '../config/config.module.ts'
import { StoreModule } from '../store/store.module.ts'
import { ApiExceptionFilter } from './api-exception.filter.ts'
import { DailyController } from './daily/daily.controller.ts'
import { DailyService } from './daily/daily.service.ts'
import { HistoryController } from './history/history.controller.ts'
import { HistoryService } from './history/history.service.ts'
import { IncidentsController } from './incidents/incidents.controller.ts'
import { IncidentsService } from './incidents/incidents.service.ts'
import { JsonResponseInterceptor } from './json-response.interceptor.ts'

/**
 * The read-only API behind /api/*. Query DTOs are validated by ZodValidationPipe, responses are
 * checked against the contract by ZodSerializerInterceptor and encoded by JsonResponseInterceptor
 * (the outer one), and every error goes through ApiExceptionFilter.
 */
@Module({
  imports: [ConfigModule, StoreModule],
  controllers: [HistoryController, DailyController, IncidentsController],
  providers: [
    HistoryService,
    DailyService,
    IncidentsService,
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: JsonResponseInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class ApiModule {}
