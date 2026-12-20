import { createZodDto } from 'nestjs-zod'
import * as z from 'zod'

import { countParam } from '../count-param.ts'

export const DEFAULT_LIMIT = 20
export const MAX_LIMIT = 100

/** GET /api/incidents?limit=20&ep=<optional id>. An ep that is present must be known, even empty. */
export class IncidentsQueryDto extends createZodDto(
  z.object({
    limit: countParam('limit', DEFAULT_LIMIT, MAX_LIMIT),
    ep: z.string().optional(),
  }),
) {}
