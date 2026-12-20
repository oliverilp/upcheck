import { incidentsResponseSchema } from '@upcheck/contract'
import { createZodDto } from 'nestjs-zod'

/** The contract's IncidentsResponse; responses are checked against it before they are sent. */
export class IncidentsResponseDto extends createZodDto(incidentsResponseSchema) {}
