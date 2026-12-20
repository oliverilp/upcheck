import { Clock } from './clock.ts'

/** The real clock. */
export class SystemClock extends Clock {
  now(): Date {
    return new Date()
  }
}
