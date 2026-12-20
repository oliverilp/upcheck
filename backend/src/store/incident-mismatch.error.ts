import { toRfc3339 } from '../domain/time.ts'
import type { Transition } from '../domain/monitor.ts'
import { opensIncident } from '../domain/monitor.ts'

/**
 * A transition's incident record wasn't where it should be: an incident to open already existed,
 * or one to close was missing. The state was saved anyway, so the checker doesn't retry the
 * transition forever.
 */
export class IncidentMismatchError extends Error {
  override readonly name = 'IncidentMismatchError'

  constructor(transition: Transition) {
    const { endpointId } = transition
    const start = toRfc3339(transition.incidentStart)
    super(
      opensIncident(transition)
        ? `incident record mismatch: incident ${endpointId} at ${start} already exists`
        : `incident record mismatch: no incident ${endpointId} at ${start} to close`,
    )
  }
}
