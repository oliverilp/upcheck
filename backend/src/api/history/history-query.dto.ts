import { historyRangeSchema } from '@upcheck/contract'
import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

const RANGES = historyRangeSchema.options

/** GET /api/history?ep=<id>&range=24h|7d|30d|1y. Both are required, ep first. */
export class HistoryQueryDto extends createZodDto(
  z.object({
    ep: z.string({ error: 'ep is required' }).min(1, 'ep is required'),
    range: z.enum(RANGES, { error: `range must be one of ${RANGES.join(', ')}` }),
  }),
) {}
