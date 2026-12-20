// Package monitor holds the domain types and the pure logic of upcheck: flap protection,
// rollup maths and uptime. It does no I/O.
package monitor

import (
	"math"
	"time"

	"github.com/oliverilp/upcheck/app/internal/contract"
)

// Status is the flap-protected status of an endpoint.
type Status string

// Status values. They match contract.EndpointStatus.
const (
	StatusUp      Status = "up"
	StatusDown    Status = "down"
	StatusUnknown Status = "unknown"
)

// CheckResult is the outcome of probing one endpoint once.
type CheckResult struct {
	EndpointID string
	// At is the run's start time (UTC, whole seconds), shared by every endpoint in a run.
	At      time.Time
	OK      bool
	Latency time.Duration
	// StatusCode is 0 when there was no HTTP response.
	StatusCode int
	// Reason is "" when OK, else fixed text such as "HTTP 502 Bad Gateway". It is shown
	// publicly, so it never contains a URL or hostname.
	Reason string
}

// State is what the checker remembers about an endpoint between runs.
type State struct {
	EndpointID string
	Status     Status
	// Since is when Status began. While down, it is the incident's start.
	Since time.Time
	// LastOK, Streak and StreakSince describe the current run of identical outcomes.
	LastOK        bool
	Streak        int
	StreakSince   time.Time
	LastCheckedAt time.Time
	LastLatency   time.Duration
	// LastReason is the reason of the latest check ("" when it passed).
	LastReason string
}

// Contract is the status as status.json spells it.
func (s Status) Contract() contract.EndpointStatus { return contract.EndpointStatus(s) }

// NewState is the state of an endpoint the checker hasn't seen before.
func NewState(endpointID string, at time.Time) State {
	return State{EndpointID: endpointID, Status: StatusUnknown, Since: at}
}

// Thresholds are the consecutive results needed to change status.
type Thresholds struct {
	Failure  int
	Recovery int
}

// Transition is a status change that opens or closes an incident and sends an alert.
type Transition struct {
	EndpointID string
	From, To   Status
	// At is when the new status began: the first check of the streak that crossed the
	// threshold. For a recovery it is the incident's end.
	At time.Time
	// IncidentStart identifies the incident: equal to At when going down, the start of the
	// incident being closed when recovering.
	IncidentStart time.Time
	// Reason is the failure reason of the check that confirmed the outage when going down,
	// "" when recovering.
	Reason string
}

// Opens reports whether the transition starts an incident.
func (t Transition) Opens() bool { return t.To == StatusDown }

// Duration is how long the closed incident lasted (zero for a transition that opens one).
func (t Transition) Duration() time.Duration {
	if t.Opens() {
		return 0
	}
	return t.At.Sub(t.IncidentStart)
}

// Evaluate applies one check result to the previous state, with flap protection: the
// status changes only after th.Failure consecutive failures or th.Recovery consecutive
// successes. It returns a Transition for unknown→down, up→down and down→up. Becoming up
// from unknown (a new endpoint) is silent.
func Evaluate(prev State, r CheckResult, th Thresholds) (State, *Transition) {
	next := prev
	next.EndpointID = r.EndpointID
	if prev.Streak > 0 && prev.LastOK == r.OK {
		next.Streak = prev.Streak + 1
	} else {
		next.Streak = 1
		next.StreakSince = r.At
	}
	next.LastOK = r.OK
	next.LastCheckedAt = r.At
	next.LastLatency = r.Latency
	next.LastReason = r.Reason

	switch {
	case r.OK && prev.Status != StatusUp && next.Streak >= th.Recovery:
		next.Status = StatusUp
		next.Since = next.StreakSince
		if prev.Status != StatusDown {
			return next, nil
		}
		return next, &Transition{
			EndpointID:    r.EndpointID,
			From:          StatusDown,
			To:            StatusUp,
			At:            next.Since,
			IncidentStart: prev.Since,
		}
	case !r.OK && prev.Status != StatusDown && next.Streak >= th.Failure:
		next.Status = StatusDown
		next.Since = next.StreakSince
		return next, &Transition{
			EndpointID:    r.EndpointID,
			From:          prev.Status,
			To:            StatusDown,
			At:            next.Since,
			IncidentStart: next.Since,
			Reason:        r.Reason,
		}
	}
	return next, nil
}

// Rollup aggregates checks. LatencySumMs covers successful checks only, so the mean
// latency is LatencySumMs / Up and timeouts don't distort it.
type Rollup struct {
	Total        int64
	Up           int64
	LatencySumMs int64
}

// RollupOf is the rollup of a single check.
func RollupOf(r CheckResult) Rollup {
	if !r.OK {
		return Rollup{Total: 1}
	}
	return Rollup{Total: 1, Up: 1, LatencySumMs: r.Latency.Milliseconds()}
}

// Add returns the sum of two rollups.
func (r Rollup) Add(o Rollup) Rollup {
	return Rollup{Total: r.Total + o.Total, Up: r.Up + o.Up, LatencySumMs: r.LatencySumMs + o.LatencySumMs}
}

// Uptime is Up/Total; false when there were no checks.
func (r Rollup) Uptime() (float64, bool) {
	if r.Total <= 0 {
		return 0, false
	}
	return float64(r.Up) / float64(r.Total), true
}

// MeanLatencyMs is the mean latency of the successful checks, rounded to whole
// milliseconds; false when none succeeded.
func (r Rollup) MeanLatencyMs() (int, bool) {
	if r.Up <= 0 {
		return 0, false
	}
	return int(math.Round(float64(r.LatencySumMs) / float64(r.Up))), true
}

// Sum adds up rollups.
func Sum(rs ...Rollup) Rollup {
	var total Rollup
	for _, r := range rs {
		total = total.Add(r)
	}
	return total
}

// Round4 rounds a ratio to 4 decimal places (99.99% precision), as the API returns it.
func Round4(f float64) float64 { return math.Round(f*10_000) / 10_000 }

// Incident is one outage of one endpoint. EndedAt is nil while it lasts.
type Incident struct {
	EndpointID string
	StartedAt  time.Time
	EndedAt    *time.Time
	Reason     string
}

// HourStart is the start of the UTC hour containing t.
func HourStart(t time.Time) time.Time {
	u := t.UTC().Unix()
	return time.Unix(u-mod(u, 3600), 0).UTC()
}

// DayOf is t's UTC date as YYYY-MM-DD.
func DayOf(t time.Time) string { return t.UTC().Format(time.DateOnly) }

func mod(a, b int64) int64 {
	m := a % b
	if m < 0 {
		m += b
	}
	return m
}
