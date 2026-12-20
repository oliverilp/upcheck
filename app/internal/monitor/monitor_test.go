package monitor

import (
	"testing"
	"time"
)

var t0 = time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

func at(minute int) time.Time { return t0.Add(time.Duration(minute) * time.Minute) }

// run feeds a sequence of outcomes (true = ok) one minute apart and returns the final
// state and every transition.
func run(t *testing.T, start State, th Thresholds, outcomes ...bool) (State, []Transition) {
	t.Helper()
	s := start
	var trs []Transition
	for i, ok := range outcomes {
		r := CheckResult{EndpointID: "ep", At: at(i), OK: ok, Latency: 120 * time.Millisecond}
		if !ok {
			r.Reason = "HTTP 503 Service Unavailable"
			r.StatusCode = 503
		}
		var tr *Transition
		s, tr = Evaluate(s, r, th)
		if tr != nil {
			trs = append(trs, *tr)
		}
	}
	return s, trs
}

func TestEvaluate(t *testing.T) {
	th := Thresholds{Failure: 2, Recovery: 1}
	fresh := NewState("ep", at(-1))
	up := State{EndpointID: "ep", Status: StatusUp, Since: at(-60), LastOK: true, Streak: 30, StreakSince: at(-60)}
	down := State{EndpointID: "ep", Status: StatusDown, Since: at(-10), LastOK: false, Streak: 9, StreakSince: at(-10)}

	tests := []struct {
		name       string
		start      State
		th         Thresholds
		outcomes   []bool
		wantStatus Status
		wantSince  time.Time
		wantTrs    []Transition
	}{
		{
			name: "unknown to up is silent", start: fresh, th: th,
			outcomes: []bool{true}, wantStatus: StatusUp, wantSince: at(0),
		},
		{
			name: "unknown stays unknown below the failure threshold", start: fresh, th: th,
			outcomes: []bool{false}, wantStatus: StatusUnknown, wantSince: at(-1),
		},
		{
			name: "unknown to down after F failures", start: fresh, th: th,
			outcomes: []bool{false, false}, wantStatus: StatusDown, wantSince: at(0),
			wantTrs: []Transition{{EndpointID: "ep", From: StatusUnknown, To: StatusDown, At: at(0), IncidentStart: at(0), Reason: "HTTP 503 Service Unavailable"}},
		},
		{
			name: "up to down after F failures, since the first failure", start: up, th: th,
			outcomes: []bool{true, false, false, false}, wantStatus: StatusDown, wantSince: at(1),
			wantTrs: []Transition{{EndpointID: "ep", From: StatusUp, To: StatusDown, At: at(1), IncidentStart: at(1), Reason: "HTTP 503 Service Unavailable"}},
		},
		{
			name: "down to up after R successes closes the incident", start: down, th: Thresholds{Failure: 2, Recovery: 2},
			outcomes: []bool{false, true, true}, wantStatus: StatusUp, wantSince: at(1),
			wantTrs: []Transition{{EndpointID: "ep", From: StatusDown, To: StatusUp, At: at(1), IncidentStart: at(-10)}},
		},
		{
			name: "flapping never transitions", start: up, th: th,
			outcomes: []bool{false, true, false, true, false, true}, wantStatus: StatusUp, wantSince: at(-60),
		},
		{
			name: "no second transition while still down", start: up, th: th,
			outcomes: []bool{false, false, false, false, false}, wantStatus: StatusDown, wantSince: at(0),
			wantTrs: []Transition{{EndpointID: "ep", From: StatusUp, To: StatusDown, At: at(0), IncidentStart: at(0), Reason: "HTTP 503 Service Unavailable"}},
		},
		{
			name: "a full outage and recovery", start: up, th: th,
			outcomes: []bool{false, false, true, true}, wantStatus: StatusUp, wantSince: at(2),
			wantTrs: []Transition{
				{EndpointID: "ep", From: StatusUp, To: StatusDown, At: at(0), IncidentStart: at(0), Reason: "HTTP 503 Service Unavailable"},
				{EndpointID: "ep", From: StatusDown, To: StatusUp, At: at(2), IncidentStart: at(0)},
			},
		},
		{
			name: "threshold 1 goes down at once", start: up, th: Thresholds{Failure: 1, Recovery: 1},
			outcomes: []bool{false}, wantStatus: StatusDown, wantSince: at(0),
			wantTrs: []Transition{{EndpointID: "ep", From: StatusUp, To: StatusDown, At: at(0), IncidentStart: at(0), Reason: "HTTP 503 Service Unavailable"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, trs := run(t, tt.start, tt.th, tt.outcomes...)
			if s.Status != tt.wantStatus || !s.Since.Equal(tt.wantSince) {
				t.Errorf("state = %s since %s, want %s since %s", s.Status, s.Since.Format(time.TimeOnly), tt.wantStatus, tt.wantSince.Format(time.TimeOnly))
			}
			if len(trs) != len(tt.wantTrs) {
				t.Fatalf("transitions = %+v, want %+v", trs, tt.wantTrs)
			}
			for i := range trs {
				if trs[i] != tt.wantTrs[i] {
					t.Errorf("transition %d = %+v, want %+v", i, trs[i], tt.wantTrs[i])
				}
			}
		})
	}
}

func TestEvaluateTracksTheLastCheck(t *testing.T) {
	s, _ := Evaluate(NewState("ep", at(0)), CheckResult{
		EndpointID: "ep", At: at(1), OK: false, Latency: 3 * time.Second, Reason: "Timed out after 3s",
	}, Thresholds{Failure: 2, Recovery: 1})
	if !s.LastCheckedAt.Equal(at(1)) || s.LastLatency != 3*time.Second || s.LastReason != "Timed out after 3s" ||
		s.Streak != 1 || !s.StreakSince.Equal(at(1)) || s.LastOK {
		t.Errorf("state = %+v", s)
	}
}

func TestTransitionDuration(t *testing.T) {
	closing := Transition{From: StatusDown, To: StatusUp, At: at(5), IncidentStart: at(1)}
	if closing.Opens() || closing.Duration() != 4*time.Minute {
		t.Errorf("closing: opens=%v duration=%s", closing.Opens(), closing.Duration())
	}
	opening := Transition{From: StatusUp, To: StatusDown, At: at(1), IncidentStart: at(1)}
	if !opening.Opens() || opening.Duration() != 0 {
		t.Errorf("opening: opens=%v duration=%s", opening.Opens(), opening.Duration())
	}
}

func TestRollupMaths(t *testing.T) {
	ok := CheckResult{OK: true, Latency: 100 * time.Millisecond}
	slowOK := CheckResult{OK: true, Latency: 201 * time.Millisecond}
	failed := CheckResult{OK: false, Latency: 10 * time.Second}

	r := Sum(RollupOf(ok), RollupOf(slowOK), RollupOf(failed))
	if r != (Rollup{Total: 3, Up: 2, LatencySumMs: 301}) {
		t.Fatalf("sum = %+v", r)
	}
	if u, ok := r.Uptime(); !ok || Round4(u) != 0.6667 {
		t.Errorf("uptime = %v %v", u, ok)
	}
	// The timeout is not part of the mean.
	if l, ok := r.MeanLatencyMs(); !ok || l != 151 {
		t.Errorf("mean latency = %v %v, want 151", l, ok)
	}

	onlyFailed := RollupOf(failed)
	if _, ok := onlyFailed.MeanLatencyMs(); ok {
		t.Error("mean latency of failed checks only should be undefined")
	}
	if u, ok := onlyFailed.Uptime(); !ok || u != 0 {
		t.Errorf("uptime of a failed check = %v %v", u, ok)
	}
	if _, ok := (Rollup{}).Uptime(); ok {
		t.Error("uptime with no checks should be undefined")
	}
}

func TestRound4(t *testing.T) {
	for in, want := range map[float64]float64{0.99994: 0.9999, 0.99995: 1, 1: 1, 0: 0, 1.0 / 3: 0.3333} {
		if got := Round4(in); got != want {
			t.Errorf("Round4(%v) = %v, want %v", in, got, want)
		}
	}
}

func TestTimeHelpers(t *testing.T) {
	tt := time.Date(2026, 12, 20, 23, 59, 59, 0, time.FixedZone("EET", 2*3600))
	if got := HourStart(tt); !got.Equal(time.Date(2026, 12, 20, 21, 0, 0, 0, time.UTC)) {
		t.Errorf("HourStart = %s", got)
	}
	if got := DayOf(tt); got != "2026-12-20" {
		t.Errorf("DayOf = %s", got)
	}
	if got := DayOf(time.Date(2026, 12, 21, 1, 0, 0, 0, time.FixedZone("EET", 2*3600))); got != "2026-12-20" {
		t.Errorf("DayOf uses UTC: got %s", got)
	}
}
