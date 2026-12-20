// Package store defines what the checker and the API need from storage. The DynamoDB
// implementation is in store/dynamo, an in-memory fake in store/memstore, and
// store/storetest holds the behaviour suite both must pass.
package store

import (
	"context"
	"errors"
	"time"

	"github.com/oliverilp/upcheck/app/internal/monitor"
)

// How long raw checks and hourly rollups are kept (DynamoDB TTL). Daily rollups, states
// and incidents are kept forever.
const (
	CheckTTL  = 14 * 24 * time.Hour
	HourlyTTL = 400 * 24 * time.Hour
)

// ErrIncidentMismatch means a transition's incident record wasn't where it should be: an
// incident to open already existed, or one to close was missing. The state was saved
// anyway, so the checker doesn't retry the transition forever.
var ErrIncidentMismatch = errors.New("incident record mismatch")

// TimedRollup is an hourly rollup; Start is the start of the UTC hour.
type TimedRollup struct {
	Start time.Time
	monitor.Rollup
}

// DatedRollup is a daily rollup; Date is the UTC day as YYYY-MM-DD.
type DatedRollup struct {
	Date string
	monitor.Rollup
}

// CheckerStore is what one checker run needs.
type CheckerStore interface {
	// States returns every saved state, keyed by endpoint id.
	States(ctx context.Context) (map[string]monitor.State, error)
	// HourlyRollups returns the hourly rollups of ep whose start is in [from, to], oldest first.
	HourlyRollups(ctx context.Context, ep string, from, to time.Time) ([]TimedRollup, error)
	// RecordCheck stores the raw check and adds it to its hourly and daily rollups. It
	// returns the hour's rollup after the update.
	RecordCheck(ctx context.Context, r monitor.CheckResult) (hour monitor.Rollup, err error)
	// SaveState stores an endpoint's state.
	SaveState(ctx context.Context, s monitor.State) error
	// SaveTransition stores the new state and opens or closes the incident, atomically.
	SaveTransition(ctx context.Context, s monitor.State, tr monitor.Transition) error
	// Retire deletes the state of an endpoint that is no longer configured, closing its
	// open incident (if it was down) at the given time.
	Retire(ctx context.Context, s monitor.State, at time.Time) error
}

// Reader is what the API needs. Results are oldest first unless noted.
type Reader interface {
	// EndpointIDs returns the ids of the endpoints the checker currently monitors (those
	// with a saved state), sorted. The API needs no configuration of its own.
	EndpointIDs(ctx context.Context) ([]string, error)
	// Checks returns the raw checks of ep made in [from, to].
	Checks(ctx context.Context, ep string, from, to time.Time) ([]monitor.CheckResult, error)
	// HourlyRollups returns the hourly rollups of ep whose start is in [from, to].
	HourlyRollups(ctx context.Context, ep string, from, to time.Time) ([]TimedRollup, error)
	// DailyRollups returns the daily rollups of ep for the UTC days fromDate..toDate.
	DailyRollups(ctx context.Context, ep string, fromDate, toDate string) ([]DatedRollup, error)
	// Incidents returns the latest incidents, newest first: of every endpoint when ep is
	// "", else of ep only.
	Incidents(ctx context.Context, ep string, limit int) ([]monitor.Incident, error)
}

// Bulk is a complete set of records, written in one go by devsetup's seed.
type Bulk struct {
	Checks    []monitor.CheckResult
	Hourly    map[string][]TimedRollup
	Daily     map[string][]DatedRollup
	States    []monitor.State
	Incidents []monitor.Incident
}

// Store is everything; both implementations provide it.
type Store interface {
	CheckerStore
	Reader
	// Load writes a Bulk, replacing any records with the same keys.
	Load(ctx context.Context, b Bulk) error
}
