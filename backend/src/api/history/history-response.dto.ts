import { historyResponseSchema } from '@upcheck/contract'
import { createZodDto } from 'nestjs-zod'

/** The contract's HistoryResponse; responses are checked against it before they are sent. */
export class HistoryResponseDto extends createZodDto(historyResponseSchema) {}
