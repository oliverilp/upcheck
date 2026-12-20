import type { CheckResult, State, Thresholds, Transition } from './monitor.ts'

/** The state after one check, and the status change it caused (if any). */
export interface Evaluation {
  readonly state: State
  readonly transition: Transition | null
}

/**
 * Applies one check result to the previous state, with flap protection: the status changes only
 * after `thresholds.failure` consecutive failures or `thresholds.recovery` consecutive successes.
 *
 * - unknown → down and up → down open an incident. It starts at the first failed check of the
 *   streak, not at the check that crossed the threshold.
 * - down → up closes it, at the first successful check of the streak.
 * - unknown → up (a new endpoint coming up) changes the status without a transition.
 */
export function evaluate(prev: State, result: CheckResult, thresholds: Thresholds): Evaluation {
  const continuesStreak = prev.streak > 0 && prev.lastOk === result.ok
  const streakSince = (continuesStreak ? prev.streakSince : null) ?? result.at
  const next: State = {
    ...prev,
    endpointId: result.endpointId,
    streak: continuesStreak ? prev.streak + 1 : 1,
    streakSince,
    lastOk: result.ok,
    lastCheckedAt: result.at,
    lastLatencyMs: result.latencyMs,
    lastReason: result.reason,
  }

  if (result.ok && prev.status !== 'up' && next.streak >= thresholds.recovery) {
    const up: State = { ...next, status: 'up', since: streakSince }
    if (prev.status !== 'down') {
      return { state: up, transition: null }
    }
    return {
      state: up,
      transition: {
        endpointId: result.endpointId,
        from: 'down',
        to: 'up',
        at: up.since,
        incidentStart: prev.since,
        reason: '',
      },
    }
  }

  if (!result.ok && prev.status !== 'down' && next.streak >= thresholds.failure) {
    const down: State = { ...next, status: 'down', since: streakSince }
    return {
      state: down,
      transition: {
        endpointId: result.endpointId,
        from: prev.status,
        to: 'down',
        at: down.since,
        incidentStart: down.since,
        reason: result.reason,
      },
    }
  }

  return { state: next, transition: null }
}
