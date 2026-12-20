import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

import { countParam } from '../count-param.ts'

export const DEFAULT_DAYS = 90
export const MAX_DAYS = 90

/** GET /api/daily?days=90 */
export class DailyQueryDto extends createZodDto(
  z.object({
    days: countParam('days', DEFAULT_DAYS, MAX_DAYS),
  }),
) {}
