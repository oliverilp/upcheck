package dynamo

import (
	"fmt"
	"time"
)

// Single-table keys. Unix times are zero-padded to 10 digits, so string order is time
// order (10 digits last until the year 2286).
//
//	EP#<id>  C#<unix>            raw check (TTL 14d)
//	EP#<id>  H#<unix hour start> hourly rollup (TTL 400d)
//	EP#<id>  D#<YYYY-MM-DD>      daily rollup (UTC)
//	EP#<id>  I#<start unix>      incident, per-endpoint copy
//	STATE    <id>                checker state
//	INC      <start unix>#<id>   incident, global copy
const (
	attrPK  = "PK"
	attrSK  = "SK"
	attrTTL = "ttl"

	statePK    = "STATE"
	incidentPK = "INC"

	checkPrefix    = "C#"
	hourPrefix     = "H#"
	dayPrefix      = "D#"
	epIncidentPref = "I#"
)

func unix10(t time.Time) string { return fmt.Sprintf("%010d", t.Unix()) }

func endpointPK(id string) string                  { return "EP#" + id }
func checkSK(at time.Time) string                  { return checkPrefix + unix10(at) }
func hourSK(hourStart time.Time) string            { return hourPrefix + unix10(hourStart) }
func daySK(date string) string                     { return dayPrefix + date }
func epIncidentSK(start time.Time) string          { return epIncidentPref + unix10(start) }
func incidentSK(start time.Time, id string) string { return unix10(start) + "#" + id }
