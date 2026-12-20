import type { Endpoint } from '../config/app-config.ts'
import type { CheckResult } from '../domain/monitor.ts'

/**
 * Checks one endpoint once. A failed check is a result, not an error: probe() never throws.
 * An abstract class so that it can be the injection token; tests bind a fake.
 */
export abstract class Prober {
  /**
   * Checks the endpoint. `at` is the run's timestamp, copied into the result. `signal` is the
   * run's: when it aborts, the check stops.
   */
  abstract probe(endpoint: Endpoint, at: Date, signal?: AbortSignal): Promise<CheckResult>
}
