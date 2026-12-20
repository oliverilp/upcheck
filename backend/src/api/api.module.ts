import { Module } from '@nestjs/common'
import { APP_FILTER, APP_PIPE } from '@nestjs/core'
import { ZodValidationPipe } from 'nestjs-zod'

import { ConfigModule } from '../config/config.module.ts'
import { StoreModule } from '../store/store.module.ts'
import { DailyController } from './daily/daily.controller.ts'
import { DailyService } from './daily/daily.service.ts'
import { HistoryController } from './history/history.controller.ts'
import { HistoryService } from './history/history.service.ts'
import { IncidentsController } from './incidents/incidents.controller.ts'
import { IncidentsService } from './incidents/incidents.service.ts'
import { NoStoreOnErrorFilter } from './no-store-on-error.filter.ts'

/**
 * The read-only API behind /api/*. Query DTOs are validated by ZodValidationPipe (a bad parameter
 * is a 400), and every error goes through NoStoreOnErrorFilter.
 */
@Module({
  imports: [ConfigModule, StoreModule],
  controllers: [HistoryController, DailyController, IncidentsController],
  providers: [
    HistoryService,
    DailyService,
    IncidentsService,
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: NoStoreOnErrorFilter },
  ],
})
export class ApiModule {}
