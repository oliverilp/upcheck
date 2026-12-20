package checker

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/notify"
	"github.com/oliverilp/upcheck/app/internal/store"
	"github.com/oliverilp/upcheck/app/internal/store/memstore"
)

var t0 = time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

// scripted returns, per endpoint, the outcomes of successive runs ("ok" or a reason).
type scripted struct {
	mu    sync.Mutex
	plan  map[string][]string
	calls map[string]int
}

func (s *scripted) Probe(_ context.Context, ep config.Endpoint, at time.Time) monitor.CheckResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := s.calls[ep.ID]
	s.calls[ep.ID]++
	outcome := "ok"
	if steps := s.plan[ep.ID]; len(steps) > 0 {
		outcome = steps[min(n, len(steps)-1)]
	}
	if outcome == "ok" {
		return monitor.CheckResult{EndpointID: ep.ID, At: at, OK: true, Latency: 120 * time.Millisecond, StatusCode: 200}
	}
	return monitor.CheckResult{EndpointID: ep.ID, At: at, Latency: 3 * time.Second, Reason: outcome}
}

type published struct {
	mu   sync.Mutex
	last []byte
	n    int
	err  error
}

func (p *published) Publish(_ context.Context, b []byte) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.last, p.n = b, p.n+1
	return p.err
}

type alerts struct {
	mu   sync.Mutex
	got  []notify.Alert
	fail bool
}

func (a *alerts) Notify(_ context.Context, al notify.Alert) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.got = append(a.got, al)
	if a.fail {
		return errors.New("telegram: HTTP 401")
	}
	return nil
}

type harness struct {
	c     *Checker
	store *memstore.Store
	probe *scripted
	pub   *published
	alert *alerts
	now   time.Time
}

func newHarness(t *testing.T, plan map[string][]string, ids ...string) *harness {
	t.Helper()
	var eps []config.Endpoint
	for _, id := range ids {
		eps = append(eps, config.Endpoint{ID: id, Name: strings.ToUpper(id), Group: "G", URL: "https://" + id + ".example.com"})
	}
	h := &harness{
		store: memstore.New(),
		probe: &scripted{plan: plan, calls: map[string]int{}},
		pub:   &published{},
		alert: &alerts{},
		now:   t0,
	}
	h.c = &Checker{
		Config: config.Config{
			Site:      config.Site{URL: "https://status.example.com"},
			Alerting:  config.Alerting{FailureThreshold: 2, RecoveryThreshold: 1},
			Endpoints: eps,
		},
		Store:     h.store,
		Prober:    h.probe,
		Publisher: h.pub,
		Notifier:  h.alert,
		Now:       func() time.Time { return h.now },
		Log:       slog.New(slog.DiscardHandler),
	}
	return h
}

// run does one round and moves the clock on a minute.
func (h *harness) run(t *testing.T) (Report, error) {
	t.Helper()
	r, err := h.c.Run(context.Background())
	h.now = h.now.Add(time.Minute)
	return r, err
}

func (h *harness) mustRun(t *testing.T) Report {
	t.Helper()
	r, err := h.run(t)
	if err != nil {
		t.Fatalf("run at %s: %v", r.At, err)
	}
	return r
}

func (h *harness) snapshot(t *testing.T) contract.StatusSnapshot {
	t.Helper()
	var s contract.StatusSnapshot
	if err := json.Unmarshal(h.pub.last, &s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestFirstRunIsSilent(t *testing.T) {
	h := newHarness(t, nil, "a", "b")
	r := h.mustRun(t)
	if len(r.Transitions) != 0 || len(h.alert.got) != 0 {
		t.Errorf("first run alerted: %v", r.Transitions)
	}
	snap := h.snapshot(t)
	if snap.Overall != contract.OverallStatusOperational || len(snap.Endpoints) != 2 {
		t.Fatalf("snapshot = %+v", snap)
	}
	a := snap.Endpoints[0]
	want := contract.EndpointSummary{
		ID: "a", Name: "A", Group: "G", Status: contract.EndpointStatusUp,
		Since: t0, LastCheckedAt: t0, LatencyMs: 120, Uptime24h: 1,
	}
	if a != want {
		t.Errorf("endpoint a = %+v, want %+v", a, want)
	}
	states, _ := h.store.States(context.Background())
	if states["a"].Status != monitor.StatusUp || states["b"].Status != monitor.StatusUp {
		t.Errorf("states = %+v", states)
	}
}

func TestOneAlertAndOneIncidentPerOutage(t *testing.T) {
	h := newHarness(t, map[string][]string{
		"a": {"ok", "HTTP 502 Bad Gateway", "Timed out after 10s", "Timed out after 10s", "ok", "ok"},
	}, "a", "b")

	var transitions []monitor.Transition
	for range 6 {
		transitions = append(transitions, h.mustRun(t).Transitions...)
		if h.now.Equal(t0.Add(3 * time.Minute)) { // after the run that crossed the threshold
			if s := h.snapshot(t); s.Overall != contract.OverallStatusDegraded || s.Endpoints[0].Status != contract.EndpointStatusDown {
				t.Errorf("while down: %+v", s)
			}
		}
	}
	if len(transitions) != 2 || len(h.alert.got) != 2 {
		t.Fatalf("transitions %+v, alerts %d", transitions, len(h.alert.got))
	}

	downAt, upAt := t0.Add(time.Minute), t0.Add(4*time.Minute)
	opened, closed := h.alert.got[0], h.alert.got[1]
	if opened.Transition.To != monitor.StatusDown || !opened.Transition.At.Equal(downAt) || opened.Transition.Reason != "Timed out after 10s" {
		t.Errorf("down alert = %+v", opened.Transition)
	}
	if opened.PageURL != "https://status.example.com/endpoints/a" || opened.Endpoint.Name != "A" {
		t.Errorf("alert = %+v", opened)
	}
	if closed.Transition.To != monitor.StatusUp || !closed.Transition.At.Equal(upAt) || closed.Transition.Duration() != 3*time.Minute {
		t.Errorf("up alert = %+v", closed.Transition)
	}

	incs, _ := h.store.Incidents(context.Background(), "", 10)
	if len(incs) != 1 || !incs[0].StartedAt.Equal(downAt) || incs[0].EndedAt == nil || !incs[0].EndedAt.Equal(upAt) ||
		incs[0].Reason != "Timed out after 10s" {
		t.Errorf("incidents = %+v", incs)
	}
	if s := h.snapshot(t); s.Overall != contract.OverallStatusOperational || !s.Endpoints[0].Since.Equal(upAt) {
		t.Errorf("after recovery: %+v", s.Endpoints[0])
	}
}

func TestFlappingNeverAlerts(t *testing.T) {
	h := newHarness(t, map[string][]string{"a": {"ok", "Connection refused", "ok", "Connection refused", "ok", "Connection refused", "ok"}}, "a")
	for range 7 {
		if r := h.mustRun(t); len(r.Transitions) != 0 {
			t.Fatalf("transition while flapping: %+v", r.Transitions)
		}
	}
	if len(h.alert.got) != 0 {
		t.Errorf("alerts = %d", len(h.alert.got))
	}
	// 4 of 7 checks passed.
	if u := h.snapshot(t).Endpoints[0].Uptime24h; u != 0.5714 {
		t.Errorf("uptime24h = %v", u)
	}
}

func TestAllDownIsOutage(t *testing.T) {
	h := newHarness(t, map[string][]string{"a": {"Connection refused"}, "b": {"Connection refused"}}, "a", "b")
	h.mustRun(t)
	if s := h.snapshot(t); s.Overall != contract.OverallStatusOperational || s.Endpoints[0].Status != contract.EndpointStatusUnknown || s.Endpoints[0].LatencyMs != 0 {
		t.Errorf("after one failure: %+v", s)
	}
	r := h.mustRun(t)
	if s := h.snapshot(t); s.Overall != contract.OverallStatusOutage || len(r.Transitions) != 2 {
		t.Errorf("after two failures: %+v, %d transitions", s.Overall, len(r.Transitions))
	}
}

func TestUptimeIncludesPreviousHours(t *testing.T) {
	h := newHarness(t, nil, "a")
	h.now = t0.Add(30 * time.Minute)
	err := h.store.Load(context.Background(), store.Bulk{Hourly: map[string][]store.TimedRollup{"a": {
		{Start: t0.Add(-24 * time.Hour), Rollup: monitor.Rollup{Total: 60}},            // outside the window
		{Start: t0.Add(-23 * time.Hour), Rollup: monitor.Rollup{Total: 60, Up: 30}},    // oldest counted
		{Start: t0.Add(-time.Hour), Rollup: monitor.Rollup{Total: 60, Up: 60}},         // newest previous
		{Start: t0, Rollup: monitor.Rollup{Total: 29, Up: 29, LatencySumMs: 29 * 100}}, // this hour so far
	}}})
	if err != nil {
		t.Fatal(err)
	}
	h.mustRun(t)
	// (30 + 60 + 29 + 1) / (60 + 60 + 29 + 1)
	if u := h.snapshot(t).Endpoints[0].Uptime24h; u != 0.8 {
		t.Errorf("uptime24h = %v, want 0.8", u)
	}
}

// failingStore makes every write for one endpoint fail.
type failingStore struct {
	*memstore.Store
	id string
}

var errThrottled = errors.New("ProvisionedThroughputExceededException")

func (f failingStore) RecordCheck(ctx context.Context, r monitor.CheckResult) (monitor.Rollup, error) {
	if r.EndpointID == f.id {
		return monitor.Rollup{}, errThrottled
	}
	return f.Store.RecordCheck(ctx, r)
}

func (f failingStore) SaveTransition(ctx context.Context, s monitor.State, tr monitor.Transition) error {
	if s.EndpointID == f.id {
		return errThrottled
	}
	return f.Store.SaveTransition(ctx, s, tr)
}

func TestOneEndpointsWriteFailureDoesNotStopOthers(t *testing.T) {
	h := newHarness(t, map[string][]string{"a": {"Connection refused"}, "b": {"Connection refused"}}, "a", "b")
	h.c.Store = failingStore{h.store, "b"}
	_, _ = h.run(t)
	r, err := h.run(t)
	if !errors.Is(err, errThrottled) || !strings.Contains(err.Error(), "b: ") || strings.Contains(err.Error(), "a: ") {
		t.Fatalf("err = %v", err)
	}
	// a's transition went through and alerted; b's wasn't saved, so no alert yet.
	if len(r.Transitions) != 1 || r.Transitions[0].EndpointID != "a" || len(h.alert.got) != 1 {
		t.Errorf("transitions %+v, alerts %d", r.Transitions, len(h.alert.got))
	}
	if h.pub.n != 2 || h.snapshot(t).Endpoints[1].Status != contract.EndpointStatusDown {
		t.Errorf("status.json not published with b's computed status")
	}

	// Once writes work again, b's transition is saved and alerted exactly once.
	h.c.Store = h.store
	r = h.mustRun(t)
	if len(r.Transitions) != 1 || r.Transitions[0].EndpointID != "b" || len(h.alert.got) != 2 {
		t.Errorf("retry: transitions %+v, alerts %d", r.Transitions, len(h.alert.got))
	}
}

func TestNotifyFailureKeepsState(t *testing.T) {
	h := newHarness(t, map[string][]string{"a": {"Connection refused"}}, "a")
	h.alert.fail = true
	h.mustRun(t)
	_, err := h.run(t)
	if err == nil || !strings.Contains(err.Error(), "a: alert") {
		t.Fatalf("err = %v", err)
	}
	states, _ := h.store.States(context.Background())
	if states["a"].Status != monitor.StatusDown {
		t.Errorf("state = %+v", states["a"])
	}
	// The next run doesn't alert again: the transition happened.
	h.alert.fail = false
	if r := h.mustRun(t); len(r.Transitions) != 0 || len(h.alert.got) != 1 {
		t.Errorf("repeat alert: %+v", r.Transitions)
	}
}

func TestRemovedEndpointIsRetired(t *testing.T) {
	h := newHarness(t, nil, "a")
	gone := monitor.State{EndpointID: "gone", Status: monitor.StatusDown, Since: t0.Add(-time.Hour), Streak: 60, StreakSince: t0.Add(-time.Hour), LastCheckedAt: t0.Add(-time.Minute)}
	err := h.store.Load(context.Background(), store.Bulk{
		States:    []monitor.State{gone},
		Incidents: []monitor.Incident{{EndpointID: "gone", StartedAt: gone.Since, Reason: "Connection refused"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	r := h.mustRun(t)
	if len(r.Retired) != 1 || r.Retired[0] != "gone" {
		t.Errorf("retired = %v", r.Retired)
	}
	states, _ := h.store.States(context.Background())
	if _, ok := states["gone"]; ok {
		t.Error("state of removed endpoint still there")
	}
	incs, _ := h.store.Incidents(context.Background(), "gone", 1)
	if len(incs) != 1 || incs[0].EndedAt == nil || !incs[0].EndedAt.Equal(t0) {
		t.Errorf("incident = %+v", incs)
	}
	if len(h.snapshot(t).Endpoints) != 1 {
		t.Error("removed endpoint in status.json")
	}
}

type statesFail struct{ *memstore.Store }

func (statesFail) States(context.Context) (map[string]monitor.State, error) {
	return nil, errThrottled
}

func TestStatesFailureAbortsBeforeWriting(t *testing.T) {
	h := newHarness(t, nil, "a")
	h.c.Store = statesFail{h.store}
	if _, err := h.run(t); !errors.Is(err, errThrottled) {
		t.Fatalf("err = %v", err)
	}
	checks, _ := h.store.Checks(context.Background(), "a", t0.Add(-time.Hour), t0.Add(time.Hour))
	if len(checks) != 0 || h.pub.n != 0 {
		t.Errorf("wrote %d checks and published %d times", len(checks), h.pub.n)
	}
}

func TestPublishFailureIsReported(t *testing.T) {
	h := newHarness(t, nil, "a")
	h.pub.err = errors.New("AccessDenied")
	if _, err := h.run(t); err == nil || !strings.Contains(err.Error(), "publish status.json") {
		t.Errorf("err = %v", err)
	}
}

func TestBuildSnapshotWithoutState(t *testing.T) {
	cfg := config.Config{Endpoints: []config.Endpoint{{ID: "new", Name: "New", Group: "G"}}}
	at := t0.Add(1500 * time.Millisecond)
	s := BuildSnapshot(cfg, nil, nil, at)
	e := s.Endpoints[0]
	if e.Status != contract.EndpointStatusUnknown || !e.Since.Equal(t0.Add(time.Second)) || !e.LastCheckedAt.Equal(e.Since) || e.Uptime24h != 0 {
		t.Errorf("summary = %+v", e)
	}
	if empty := BuildSnapshot(config.Config{}, nil, nil, at); empty.Endpoints == nil || empty.Overall != contract.OverallStatusOperational {
		t.Errorf("empty = %+v", empty)
	}
}

func TestBuildSnapshotPublishesTheSite(t *testing.T) {
	cfg := config.Config{Site: config.Site{URL: "https://status.example.com", Title: "Example Status", Description: "Example's services."}}
	s := BuildSnapshot(cfg, nil, nil, t0)
	if s.Site.Title != "Example Status" || s.Site.Description != "Example's services." || s.Site.LogoURL != nil {
		t.Errorf("site = %+v", s.Site)
	}
	cfg.Site.LogoURL = "/logo.svg"
	if s := BuildSnapshot(cfg, nil, nil, t0); s.Site.LogoURL == nil || *s.Site.LogoURL != "/logo.svg" {
		t.Errorf("logoUrl = %v", s.Site.LogoURL)
	}
}
