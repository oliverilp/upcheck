// The domain model and the pure logic of upcheck: flap protection and rollup maths. No I/O.

export {
  evaluate,
  incidentDuration,
  newState,
  opensIncident,
  type Evaluation,
} from './flap-protection.ts'
export { EMPTY_ROLLUP, meanLatencyMs, rollupOf, round4, sumRollups, uptimeOf } from './rollup.ts'
export type {
  CheckResult,
  EndpointState,
  Incident,
  Rollup,
  Status,
  Thresholds,
  Transition,
} from './types.ts'
