// The HTTP checks: a Prober type and the undici implementation. Failure reasons come from a
// fixed vocabulary, never from error messages (they can contain URLs).

export { createHttpProber, type HttpProberOptions } from './http-prober.ts'
export { REASONS, reasonForError } from './reasons.ts'
export { statusReason } from './status-text.ts'
export { MAX_BODY_BYTES, USER_AGENT, type Prober } from './types.ts'
