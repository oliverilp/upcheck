// Package storetest is the behaviour suite every store.Store must pass. memstore runs it in
// unit tests and the DynamoDB store in integration tests, so the fake can't drift from
// the real thing.
package storetest

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
)

// Factory returns a new, empty store for one test.
type Factory func(t *testing.T) store.Store

// Base is a whole-second UTC time on an hour boundary that every test builds on.
var Base = time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

// Run runs the suite.
func Run(t *testing.T, newStore Factory) {
	tests := map[string]func(*testing.T, store.Store){
		"RecordCheck adds up rollups":       testRecordCheckAddsUp,
		"Checks are bounded and ascending":  testChecksRange,
		"Hourly rollups are bounded":        testHourlyRange,
		"Daily rollups are bounded":         testDailyRange,
		"Endpoints are isolated":            testEndpointsIsolated,
		"States round-trip":                 testStatesRoundTrip,
		"EndpointIDs lists states in order": testEndpointIDs,
		"A transition opens and closes":     testTransitionOpenClose,
		"Incidents are newest first":        testIncidentOrder,
		"Closing a missing incident":        testCloseMissingIncident,
		"Opening an incident twice":         testOpenTwice,
		"Retire closes and deletes":         testRetire,
		"Load writes every kind of record":  testLoad,
		"Empty reads return empty, not nil": testEmptyReads,
	}
	for name, fn := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			fn(t, newStore(t))
		})
	}
}

func check(ep string, at time.Time, ok bool, latencyMs int) monitor.CheckResult {
	r := monitor.CheckResult{EndpointID: ep, At: at, OK: ok, Latency: time.Duration(latencyMs) * time.Millisecond, StatusCode: 200}
	if !ok {
		r.StatusCode = 503
		r.Reason = "HTTP 503 Service Unavailable"
	}
	return r
}

func record(t *testing.T, s store.Store, rs ...monitor.CheckResult) monitor.Rollup {
	t.Helper()
	var last monitor.Rollup
	for _, r := range rs {
		var err error
		if last, err = s.RecordCheck(context.Background(), r); err != nil {
			t.Fatalf("RecordCheck: %v", err)
		}
	}
	return last
}

// must(s.Method(...))(t) fails the test on an error and returns the value.
func must[T any](v T, err error) func(*testing.T) T {
	return func(t *testing.T) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

func testRecordCheckAddsUp(t *testing.T, s store.Store) {
	ctx := context.Background()
	first := record(t, s, check("a", Base.Add(time.Minute), true, 100))
	if first != (monitor.Rollup{Total: 1, Up: 1, LatencySumMs: 100}) {
		t.Errorf("hour after one check = %+v", first)
	}
	hour := record(t, s,
		check("a", Base.Add(2*time.Minute), false, 10_000),
		check("a", Base.Add(3*time.Minute), true, 150),
	)
	want := monitor.Rollup{Total: 3, Up: 2, LatencySumMs: 250}
	if hour != want {
		t.Errorf("RecordCheck returned hour %+v, want %+v", hour, want)
	}
	hours := must(s.HourlyRollups(ctx, "a", Base, Base))(t)
	if len(hours) != 1 || !hours[0].Start.Equal(Base) || hours[0].Rollup != want {
		t.Errorf("hourly = %+v", hours)
	}
	days := must(s.DailyRollups(ctx, "a", "2026-12-20", "2026-12-20"))(t)
	if len(days) != 1 || days[0].Date != "2026-12-20" || days[0].Rollup != want {
		t.Errorf("daily = %+v", days)
	}
}

func testChecksRange(t *testing.T, s store.Store) {
	var rs []monitor.CheckResult
	for i := range 5 {
		rs = append(rs, check("a", Base.Add(time.Duration(i)*time.Minute), i != 2, 100+i))
	}
	record(t, s, rs...)
	got := must(s.Checks(context.Background(), "a", Base.Add(time.Minute), Base.Add(3*time.Minute)))(t)
	if !reflect.DeepEqual(got, rs[1:4]) {
		t.Errorf("Checks = %+v\nwant %+v", got, rs[1:4])
	}
}

func testHourlyRange(t *testing.T, s store.Store) {
	for h := range 4 {
		record(t, s, check("a", Base.Add(time.Duration(h)*time.Hour+30*time.Minute), true, 100))
	}
	got := must(s.HourlyRollups(context.Background(), "a", Base.Add(time.Hour), Base.Add(2*time.Hour)))(t)
	if len(got) != 2 || !got[0].Start.Equal(Base.Add(time.Hour)) || !got[1].Start.Equal(Base.Add(2*time.Hour)) {
		t.Errorf("HourlyRollups = %+v", got)
	}
}

func testDailyRange(t *testing.T, s store.Store) {
	for d := range 4 {
		record(t, s, check("a", Base.AddDate(0, 0, d), d != 1, 100))
	}
	got := must(s.DailyRollups(context.Background(), "a", "2026-12-21", "2026-12-22"))(t)
	want := []store.DatedRollup{
		{Date: "2026-12-21", Rollup: monitor.Rollup{Total: 1}},
		{Date: "2026-12-22", Rollup: monitor.Rollup{Total: 1, Up: 1, LatencySumMs: 100}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("DailyRollups = %+v", got)
	}
}

func testEndpointsIsolated(t *testing.T, s store.Store) {
	ctx := context.Background()
	record(t, s, check("a", Base, true, 1), check("ab", Base, false, 1))
	if got := must(s.Checks(ctx, "a", Base, Base))(t); len(got) != 1 || !got[0].OK {
		t.Errorf("checks of a = %+v", got)
	}
	if got := must(s.HourlyRollups(ctx, "b", Base, Base.Add(time.Hour)))(t); len(got) != 0 {
		t.Errorf("hourly of b = %+v", got)
	}
}

func state(ep string, status monitor.Status, since time.Time) monitor.State {
	return monitor.State{
		EndpointID: ep, Status: status, Since: since,
		LastOK: status != monitor.StatusDown, Streak: 3, StreakSince: since,
		LastCheckedAt: since.Add(2 * time.Minute), LastLatency: 123 * time.Millisecond,
	}
}

func testStatesRoundTrip(t *testing.T, s store.Store) {
	ctx := context.Background()
	a := state("a", monitor.StatusUp, Base)
	b := state("b", monitor.StatusDown, Base.Add(time.Minute))
	b.LastReason = "Connection refused"
	for _, st := range []monitor.State{a, b} {
		if err := s.SaveState(ctx, st); err != nil {
			t.Fatal(err)
		}
	}
	got := must(s.States(ctx))(t)
	if !reflect.DeepEqual(got, map[string]monitor.State{"a": a, "b": b}) {
		t.Errorf("States = %+v", got)
	}
	a.Streak = 4
	_ = s.SaveState(ctx, a)
	if got := must(s.States(ctx))(t); got["a"].Streak != 4 {
		t.Errorf("SaveState didn't overwrite: %+v", got["a"])
	}
}

func testEndpointIDs(t *testing.T, s store.Store) {
	ctx := context.Background()
	if got := must(s.EndpointIDs(ctx))(t); got == nil || len(got) != 0 {
		t.Errorf("EndpointIDs of an empty store = %#v, want empty", got)
	}
	for _, id := range []string{"web", "api", "docs"} {
		if err := s.SaveState(ctx, state(id, monitor.StatusUp, Base)); err != nil {
			t.Fatal(err)
		}
	}
	if got := must(s.EndpointIDs(ctx))(t); !reflect.DeepEqual(got, []string{"api", "docs", "web"}) {
		t.Errorf("EndpointIDs = %v", got)
	}
	states := must(s.States(ctx))(t)
	if err := s.Retire(ctx, states["docs"], Base.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := must(s.EndpointIDs(ctx))(t); !reflect.DeepEqual(got, []string{"api", "web"}) {
		t.Errorf("EndpointIDs after Retire = %v", got)
	}
}

func testTransitionOpenClose(t *testing.T, s store.Store) {
	ctx := context.Background()
	start := Base.Add(5 * time.Minute)
	down := state("a", monitor.StatusDown, start)
	open := monitor.Transition{EndpointID: "a", From: monitor.StatusUp, To: monitor.StatusDown, At: start, IncidentStart: start, Reason: "Timed out after 10s"}
	if err := s.SaveTransition(ctx, down, open); err != nil {
		t.Fatal(err)
	}
	wantOpen := monitor.Incident{EndpointID: "a", StartedAt: start, Reason: "Timed out after 10s"}
	for _, ep := range []string{"", "a"} {
		if got := must(s.Incidents(ctx, ep, 10))(t); !reflect.DeepEqual(got, []monitor.Incident{wantOpen}) {
			t.Errorf("Incidents(%q) after opening = %+v", ep, got)
		}
	}
	if got := must(s.States(ctx))(t); got["a"].Status != monitor.StatusDown {
		t.Errorf("state after opening = %+v", got["a"])
	}

	end := start.Add(290 * time.Second)
	up := state("a", monitor.StatusUp, end)
	closing := monitor.Transition{EndpointID: "a", From: monitor.StatusDown, To: monitor.StatusUp, At: end, IncidentStart: start}
	if err := s.SaveTransition(ctx, up, closing); err != nil {
		t.Fatal(err)
	}
	wantClosed := wantOpen
	wantClosed.EndedAt = &end
	for _, ep := range []string{"", "a"} {
		if got := must(s.Incidents(ctx, ep, 10))(t); !reflect.DeepEqual(got, []monitor.Incident{wantClosed}) {
			t.Errorf("Incidents(%q) after closing = %+v", ep, got)
		}
	}
	if got := must(s.States(ctx))(t); got["a"].Status != monitor.StatusUp {
		t.Errorf("state after closing = %+v", got["a"])
	}
}

func openIncident(t *testing.T, s store.Store, ep string, start time.Time) {
	t.Helper()
	tr := monitor.Transition{EndpointID: ep, From: monitor.StatusUp, To: monitor.StatusDown, At: start, IncidentStart: start, Reason: "HTTP 502 Bad Gateway"}
	if err := s.SaveTransition(context.Background(), state(ep, monitor.StatusDown, start), tr); err != nil {
		t.Fatal(err)
	}
}

func testIncidentOrder(t *testing.T, s store.Store) {
	ctx := context.Background()
	openIncident(t, s, "a", Base)
	openIncident(t, s, "b", Base.Add(time.Hour))
	openIncident(t, s, "a", Base.Add(2*time.Hour))
	openIncident(t, s, "c", Base.Add(2*time.Hour)) // same second as a's: ordered by id, descending

	ids := func(incs []monitor.Incident) []string {
		out := []string{}
		for _, i := range incs {
			out = append(out, i.EndpointID+"@"+i.StartedAt.Format("15"))
		}
		return out
	}
	if got := ids(must(s.Incidents(ctx, "", 3))(t)); !reflect.DeepEqual(got, []string{"c@12", "a@12", "b@11"}) {
		t.Errorf("Incidents(all, 3) = %v", got)
	}
	if got := ids(must(s.Incidents(ctx, "a", 10))(t)); !reflect.DeepEqual(got, []string{"a@12", "a@10"}) {
		t.Errorf("Incidents(a) = %v", got)
	}
	if got := ids(must(s.Incidents(ctx, "a", 1))(t)); !reflect.DeepEqual(got, []string{"a@12"}) {
		t.Errorf("Incidents(a, 1) = %v", got)
	}
}

func testCloseMissingIncident(t *testing.T, s store.Store) {
	ctx := context.Background()
	up := state("a", monitor.StatusUp, Base)
	tr := monitor.Transition{EndpointID: "a", From: monitor.StatusDown, To: monitor.StatusUp, At: Base, IncidentStart: Base.Add(-time.Hour)}
	if err := s.SaveTransition(ctx, up, tr); !errors.Is(err, store.ErrIncidentMismatch) {
		t.Fatalf("err = %v, want ErrIncidentMismatch", err)
	}
	if got := must(s.States(ctx))(t); got["a"].Status != monitor.StatusUp {
		t.Errorf("state wasn't saved: %+v", got)
	}
	if got := must(s.Incidents(ctx, "", 10))(t); len(got) != 0 {
		t.Errorf("closing a missing incident created one: %+v", got)
	}
}

func testOpenTwice(t *testing.T, s store.Store) {
	ctx := context.Background()
	openIncident(t, s, "a", Base)
	down := state("a", monitor.StatusDown, Base)
	down.Streak = 7
	tr := monitor.Transition{EndpointID: "a", From: monitor.StatusUp, To: monitor.StatusDown, At: Base, IncidentStart: Base, Reason: "other"}
	if err := s.SaveTransition(ctx, down, tr); !errors.Is(err, store.ErrIncidentMismatch) {
		t.Fatalf("err = %v, want ErrIncidentMismatch", err)
	}
	if got := must(s.States(ctx))(t); got["a"].Streak != 7 {
		t.Errorf("state wasn't saved: %+v", got["a"])
	}
	if got := must(s.Incidents(ctx, "a", 10))(t); len(got) != 1 || got[0].Reason != "HTTP 502 Bad Gateway" {
		t.Errorf("the first incident was changed: %+v", got)
	}
}

func testRetire(t *testing.T, s store.Store) {
	ctx := context.Background()
	openIncident(t, s, "gone", Base)
	if err := s.SaveState(ctx, state("old", monitor.StatusUp, Base)); err != nil {
		t.Fatal(err)
	}
	states := must(s.States(ctx))(t)
	at := Base.Add(time.Hour)
	for _, id := range []string{"gone", "old"} {
		if err := s.Retire(ctx, states[id], at); err != nil {
			t.Fatalf("Retire(%s): %v", id, err)
		}
	}
	if got := must(s.States(ctx))(t); len(got) != 0 {
		t.Errorf("states after Retire = %+v", got)
	}
	incs := must(s.Incidents(ctx, "gone", 10))(t)
	if len(incs) != 1 || incs[0].EndedAt == nil || !incs[0].EndedAt.Equal(at) {
		t.Errorf("incident after Retire = %+v", incs)
	}
	if all := must(s.Incidents(ctx, "", 10))(t); len(all) != 1 || all[0].EndedAt == nil {
		t.Errorf("global incident copy after Retire = %+v", all)
	}
}

func testLoad(t *testing.T, s store.Store) {
	ctx := context.Background()
	end := Base.Add(-time.Hour)
	b := store.Bulk{
		Checks: []monitor.CheckResult{check("a", Base, true, 42), check("a", Base.Add(time.Minute), false, 7)},
		Hourly: map[string][]store.TimedRollup{"a": {{Start: Base, Rollup: monitor.Rollup{Total: 60, Up: 59, LatencySumMs: 5900}}}},
		Daily:  map[string][]store.DatedRollup{"a": {{Date: "2026-12-19", Rollup: monitor.Rollup{Total: 1440, Up: 1400, LatencySumMs: 140_000}}}},
		States: []monitor.State{state("a", monitor.StatusUp, Base)},
		Incidents: []monitor.Incident{
			{EndpointID: "a", StartedAt: Base.Add(-2 * time.Hour), EndedAt: &end, Reason: "Connection refused"},
		},
	}
	if err := s.Load(ctx, b); err != nil {
		t.Fatal(err)
	}
	if got := must(s.Checks(ctx, "a", Base, Base.Add(time.Hour)))(t); !reflect.DeepEqual(got, b.Checks) {
		t.Errorf("checks = %+v", got)
	}
	if got := must(s.HourlyRollups(ctx, "a", Base, Base))(t); !reflect.DeepEqual(got, b.Hourly["a"]) {
		t.Errorf("hourly = %+v", got)
	}
	if got := must(s.DailyRollups(ctx, "a", "2026-12-19", "2026-12-19"))(t); !reflect.DeepEqual(got, b.Daily["a"]) {
		t.Errorf("daily = %+v", got)
	}
	if got := must(s.States(ctx))(t); !reflect.DeepEqual(got["a"], b.States[0]) {
		t.Errorf("state = %+v", got["a"])
	}
	for _, ep := range []string{"", "a"} {
		if got := must(s.Incidents(ctx, ep, 5))(t); !reflect.DeepEqual(got, b.Incidents) {
			t.Errorf("Incidents(%q) = %+v", ep, got)
		}
	}
}

func testEmptyReads(t *testing.T, s store.Store) {
	ctx := context.Background()
	if got := must(s.Checks(ctx, "none", Base, Base))(t); got == nil {
		t.Error("Checks returned nil")
	}
	if got := must(s.HourlyRollups(ctx, "none", Base, Base))(t); got == nil {
		t.Error("HourlyRollups returned nil")
	}
	if got := must(s.DailyRollups(ctx, "none", "2026-01-01", "2026-12-31"))(t); got == nil {
		t.Error("DailyRollups returned nil")
	}
	if got := must(s.Incidents(ctx, "", 5))(t); got == nil {
		t.Error("Incidents returned nil")
	}
	if got := must(s.States(ctx))(t); got == nil {
		t.Error("States returned nil")
	}
}
