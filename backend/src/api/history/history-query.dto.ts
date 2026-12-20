import { historyRangeSchema } from '@upcheck/contract'
import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

/** GET /api/history?ep=<id>&range=24h|7d|30d|1y */
export class HistoryQueryDto extends createZodDto(
  z.object({
    ep: z.string().min(1),
    range: z.enum(historyRangeSchema.options),
  }),
) {}
