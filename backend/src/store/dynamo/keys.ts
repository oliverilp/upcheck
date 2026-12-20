import type { EpochSeconds } from '../../shared/index.ts'

// Single-table keys. Unix times are zero-padded to 10 digits, so string order is time order
// (10 digits last until the year 2286).
//
//   EP#<id>  C#<unix>             raw check (TTL 14d)
//   EP#<id>  H#<unix hour start>  hourly rollup (TTL 400d)
//   EP#<id>  D#<YYYY-MM-DD>       daily rollup (UTC)
//   EP#<id>  I#<start unix>       incident, per-endpoint copy
//   STATE    <id>                 checker state
//   INC      <start unix>#<id>    incident, global copy
//   ALERT    <unix>#<id>          alert not delivered yet (TTL 7d)

export const STATE_PK = 'STATE'
export const INCIDENT_PK = 'INC'
export const ALERT_PK = 'ALERT'
export const CHECK_PREFIX = 'C#'
export const HOUR_PREFIX = 'H#'
export const DAY_PREFIX = 'D#'
export const ENDPOINT_INCIDENT_PREFIX = 'I#'

export type Key = { PK: string; SK: string }

const unix10 = (seconds: EpochSeconds) => String(seconds).padStart(10, '0')

export const endpointPK = (id: string) => `EP#${id}`
export const checkSK = (at: EpochSeconds) => CHECK_PREFIX + unix10(at)
export const hourSK = (hourStart: EpochSeconds) => HOUR_PREFIX + unix10(hourStart)
export const daySK = (date: string) => DAY_PREFIX + date
export const endpointIncidentSK = (start: EpochSeconds) => ENDPOINT_INCIDENT_PREFIX + unix10(start)
export const incidentSK = (start: EpochSeconds, id: string) => `${unix10(start)}#${id}`
export const alertSK = (at: EpochSeconds, id: string) => `${unix10(at)}#${id}`

/** Parses "<prefix><10-digit unix>"; a malformed key gives 0. */
export function unixFromSK(sk: string, prefix: string): EpochSeconds {
  const digits = sk.slice(prefix.length)
  return /^\d*$/.test(digits) ? Number(digits) : 0
}
