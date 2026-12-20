// Single-table keys. Unix times are zero-padded to 10 digits, so string order is time order
// (10 digits last until the year 2286).
//
//   PK        SK
//   EP#<id>   C#<unix>             raw check (TTL 14 d)
//   EP#<id>   H#<unix hour start>  hourly rollup (TTL 400 d)
//   EP#<id>   D#<YYYY-MM-DD>       daily rollup (UTC)
//   EP#<id>   I#<start unix>       incident, per-endpoint copy
//   STATE     <id>                 checker state
//   INC       <start unix>#<id>    incident, global copy

import { NEVER, fromUnixSeconds, unixSeconds } from '../../domain/time.ts'

export const STATE_PK = 'STATE'
export const INCIDENT_PK = 'INC'

export const CHECK_PREFIX = 'C#'
export const HOUR_PREFIX = 'H#'
export const DAY_PREFIX = 'D#'
export const ENDPOINT_INCIDENT_PREFIX = 'I#'

/** Unix seconds, zero-padded to 10 characters (like Go's %010d). */
export function unix10(date: Date): string {
  const seconds = unixSeconds(date)
  return seconds < 0 ? `-${String(-seconds).padStart(9, '0')}` : String(seconds).padStart(10, '0')
}

export const endpointPk = (endpointId: string): string => `EP#${endpointId}`
export const checkSk = (at: Date): string => CHECK_PREFIX + unix10(at)
export const hourSk = (hourStart: Date): string => HOUR_PREFIX + unix10(hourStart)
export const daySk = (date: string): string => DAY_PREFIX + date
export const endpointIncidentSk = (start: Date): string => ENDPOINT_INCIDENT_PREFIX + unix10(start)
export const incidentSk = (start: Date, endpointId: string): string =>
  `${unix10(start)}#${endpointId}`

/** Parses "<prefix><unix seconds>". A malformed key gives NEVER, like Go's zero time. */
export function timeFromSk(sk: string, prefix: string): Date {
  const digits = sk.slice(prefix.length)
  return /^\d*$/.test(digits) ? fromUnixSeconds(Number(digits)) : NEVER
}
