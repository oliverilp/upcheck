// Package memstore is an in-memory store.Store for tests. It behaves like the DynamoDB
// store (the storetest suite checks both), except that nothing expires.
package memstore

import (
	"context"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
)

// Store is safe for concurrent use.
type Store struct {
	mu        sync.Mutex
	checks    map[string]map[int64]monitor.CheckResult // endpoint → unix second → check
	hourly    map[string]map[int64]monitor.Rollup      // endpoint → hour start → rollup
	daily     map[string]map[string]monitor.Rollup     // endpoint → date → rollup
	states    map[string]monitor.State
	incidents map[string]map[int64]monitor.Incident // endpoint → start → incident
}

var _ store.Store = (*Store)(nil)

// New returns an empty store.
func New() *Store {
	return &Store{
		checks:    map[string]map[int64]monitor.CheckResult{},
		hourly:    map[string]map[int64]monitor.Rollup{},
		daily:     map[string]map[string]monitor.Rollup{},
		states:    map[string]monitor.State{},
		incidents: map[string]map[int64]monitor.Incident{},
	}
}

// States implements store.CheckerStore.
func (s *Store) States(context.Context) (map[string]monitor.State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]monitor.State, len(s.states))
	for id, st := range s.states {
		out[id] = st
	}
	return out, nil
}

// EndpointIDs implements store.Reader.
func (s *Store) EndpointIDs(context.Context) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ids := make([]string, 0, len(s.states))
	for id := range s.states {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids, nil
}

// RecordCheck implements store.CheckerStore.
func (s *Store) RecordCheck(_ context.Context, r monitor.CheckResult) (monitor.Rollup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r = normalizeCheck(r)
	inner(s.checks, r.EndpointID)[r.At.Unix()] = r
	add := monitor.RollupOf(r)
	hours := inner(s.hourly, r.EndpointID)
	h := monitor.HourStart(r.At).Unix()
	hours[h] = hours[h].Add(add)
	days := inner(s.daily, r.EndpointID)
	d := monitor.DayOf(r.At)
	days[d] = days[d].Add(add)
	return hours[h], nil
}

// SaveState implements store.CheckerStore.
func (s *Store) SaveState(_ context.Context, st monitor.State) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.states[st.EndpointID] = normalize(st)
	return nil
}

// SaveTransition implements store.CheckerStore.
func (s *Store) SaveTransition(_ context.Context, st monitor.State, tr monitor.Transition) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.states[st.EndpointID] = normalize(st)
	incs := inner(s.incidents, tr.EndpointID)
	start := tr.IncidentStart.Unix()
	inc, exists := incs[start]
	if tr.Opens() {
		if exists {
			return fmt.Errorf("%w: incident %s at %d already exists", store.ErrIncidentMismatch, tr.EndpointID, start)
		}
		incs[start] = monitor.Incident{EndpointID: tr.EndpointID, StartedAt: utcSecond(tr.IncidentStart), Reason: tr.Reason}
		return nil
	}
	if !exists {
		return fmt.Errorf("%w: no incident %s at %d to close", store.ErrIncidentMismatch, tr.EndpointID, start)
	}
	end := utcSecond(tr.At)
	inc.EndedAt = &end
	incs[start] = inc
	return nil
}

// Retire implements store.CheckerStore.
func (s *Store) Retire(_ context.Context, st monitor.State, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.states, st.EndpointID)
	if st.Status != monitor.StatusDown {
		return nil
	}
	incs := inner(s.incidents, st.EndpointID)
	if inc, ok := incs[st.Since.Unix()]; ok && inc.EndedAt == nil {
		end := utcSecond(at)
		inc.EndedAt = &end
		incs[st.Since.Unix()] = inc
	}
	return nil
}

// Checks implements store.Reader.
func (s *Store) Checks(_ context.Context, ep string, from, to time.Time) ([]monitor.CheckResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []monitor.CheckResult{}
	for sec, c := range s.checks[ep] {
		if sec >= from.Unix() && sec <= to.Unix() {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out, nil
}

// HourlyRollups implements store.Reader and store.CheckerStore.
func (s *Store) HourlyRollups(_ context.Context, ep string, from, to time.Time) ([]store.TimedRollup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []store.TimedRollup{}
	for sec, r := range s.hourly[ep] {
		if sec >= from.Unix() && sec <= to.Unix() {
			out = append(out, store.TimedRollup{Start: time.Unix(sec, 0).UTC(), Rollup: r})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Start.Before(out[j].Start) })
	return out, nil
}

// DailyRollups implements store.Reader.
func (s *Store) DailyRollups(_ context.Context, ep, fromDate, toDate string) ([]store.DatedRollup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []store.DatedRollup{}
	for date, r := range s.daily[ep] {
		if date >= fromDate && date <= toDate {
			out = append(out, store.DatedRollup{Date: date, Rollup: r})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out, nil
}

// Incidents implements store.Reader. Ties on the start time are ordered by endpoint id,
// descending, like the DynamoDB sort key "<start>#<id>".
func (s *Store) Incidents(_ context.Context, ep string, limit int) ([]monitor.Incident, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []monitor.Incident{}
	for id, incs := range s.incidents {
		if ep != "" && id != ep {
			continue
		}
		for _, inc := range incs {
			out = append(out, inc)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].StartedAt.Equal(out[j].StartedAt) {
			return out[i].StartedAt.After(out[j].StartedAt)
		}
		return out[i].EndpointID > out[j].EndpointID
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// Load implements store.Store.
func (s *Store) Load(_ context.Context, b store.Bulk) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range b.Checks {
		c = normalizeCheck(c)
		inner(s.checks, c.EndpointID)[c.At.Unix()] = c
	}
	for ep, rs := range b.Hourly {
		for _, r := range rs {
			inner(s.hourly, ep)[r.Start.Unix()] = r.Rollup
		}
	}
	for ep, rs := range b.Daily {
		for _, r := range rs {
			inner(s.daily, ep)[r.Date] = r.Rollup
		}
	}
	for _, st := range b.States {
		s.states[st.EndpointID] = normalize(st)
	}
	for _, inc := range b.Incidents {
		inner(s.incidents, inc.EndpointID)[inc.StartedAt.Unix()] = inc
	}
	return nil
}

// normalize keeps what DynamoDB keeps: UTC seconds and whole milliseconds.
func normalize(st monitor.State) monitor.State {
	st.Since = utcSecond(st.Since)
	st.StreakSince = utcSecond(st.StreakSince)
	st.LastCheckedAt = utcSecond(st.LastCheckedAt)
	st.LastLatency = st.LastLatency.Truncate(time.Millisecond)
	return st
}

func normalizeCheck(c monitor.CheckResult) monitor.CheckResult {
	c.At = utcSecond(c.At)
	c.Latency = c.Latency.Truncate(time.Millisecond)
	return c
}

func utcSecond(t time.Time) time.Time { return t.UTC().Truncate(time.Second) }

func inner[K comparable, V any](m map[string]map[K]V, key string) map[K]V {
	if m[key] == nil {
		m[key] = map[K]V{}
	}
	return m[key]
}
