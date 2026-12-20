import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

/** GET /api/incidents?limit=1..100 (default 20)&ep=<optional id> */
export class IncidentsQueryDto extends createZodDto(
  z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    ep: z.string().optional(),
  }),
) {}
