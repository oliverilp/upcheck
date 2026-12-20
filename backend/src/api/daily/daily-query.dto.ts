import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

/** GET /api/daily?days=1..90 (default 90) */
export class DailyQueryDto extends createZodDto(
  z.object({
    days: z.coerce.number().int().min(1).max(90).default(90),
  }),
) {}
