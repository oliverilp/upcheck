import type { EpochSeconds } from '../shared/index.ts'

import type { CheckResult, EndpointState, Thresholds, Transition } from './types.ts'

/** The state of an endpoint the checker hasn't seen before. */
export function newState(endpointId: string, at: EpochSeconds): EndpointState {
  return {
    endpointId,
    status: 'unknown',
    since: at,
    lastOk: false,
    streak: 0,
    streakSince: at,
    lastCheckedAt: at,
    lastLatencyMs: 0,
    lastReason: '',
  }
}

export type Evaluation = {
  state: EndpointState
  /** Set for unknown→down, up→down and down→up. */
  transition?: Transition | undefined
}

/**
 * Applies one check result to the previous state, with flap protection: the status changes
 * only after `failure` consecutive failures or `recovery` consecutive successes. Becoming up
 * from unknown (a new endpoint) is silent: it has no transition.
 */
export function evaluate(
  prev: EndpointState,
  result: CheckResult,
  thresholds: Thresholds,
): Evaluation {
  const continuesStreak = prev.streak > 0 && prev.lastOk === result.ok
  const next: EndpointState = {
    ...prev,
    endpointId: result.endpointId,
    streak: continuesStreak ? prev.streak + 1 : 1,
    streakSince: continuesStreak ? prev.streakSince : result.at,
    lastOk: result.ok,
    lastCheckedAt: result.at,
    lastLatencyMs: result.latencyMs,
    lastReason: result.reason,
  }

  if (result.ok && prev.status !== 'up' && next.streak >= thresholds.recovery) {
    const state: EndpointState = { ...next, status: 'up', since: next.streakSince }
    if (prev.status !== 'down') return { state }
    return {
      state,
      transition: {
        endpointId: result.endpointId,
        from: 'down',
        to: 'up',
        at: state.since,
        incidentStart: prev.since,
        reason: '',
      },
    }
  }

  if (!result.ok && prev.status !== 'down' && next.streak >= thresholds.failure) {
    const state: EndpointState = { ...next, status: 'down', since: next.streakSince }
    return {
      state,
      transition: {
        endpointId: result.endpointId,
        from: prev.status,
        to: 'down',
        at: state.since,
        incidentStart: state.since,
        reason: result.reason,
      },
    }
  }

  return { state: next }
}

/** Whether the transition starts an incident. */
export function opensIncident(transition: Transition): boolean {
  return transition.to === 'down'
}

/** How long the closed incident lasted, in seconds (0 for a transition that opens one). */
export function incidentDuration(transition: Transition): number {
  return opensIncident(transition) ? 0 : transition.at - transition.incidentStart
}
