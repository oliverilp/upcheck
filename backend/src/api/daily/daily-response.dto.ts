import { dailyResponseSchema } from '@upcheck/contract'
import { createZodDto } from 'nestjs-zod'

/** The contract's DailyResponse; responses are checked against it before they are sent. */
export class DailyResponseDto extends createZodDto(dailyResponseSchema) {}
