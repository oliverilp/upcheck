/** The current time. Inject it instead of calling `new Date()`, so tests can control time. */
export abstract class Clock {
  abstract now(): Date
}
