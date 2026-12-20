package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambdaurl"

	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
	"github.com/oliverilp/upcheck/app/internal/store/memstore"
)

// now is mid-hour, so the windows have a partial last bucket.
var now = time.Date(2026, 12, 20, 10, 17, 30, 0, time.UTC)

// monitored are the endpoints the checker keeps a state for; the API knows only these.
var monitored = []string{"a", "b"}

// seeded returns a store holding b plus a state for every monitored endpoint.
func seeded(t *testing.T, b store.Bulk) *memstore.Store {
	t.Helper()
	for _, id := range monitored {
		b.States = append(b.States, monitor.NewState(id, now.Add(-time.Hour)))
	}
	st := memstore.New()
	if err := st.Load(context.Background(), b); err != nil {
		t.Fatal(err)
	}
	return st
}

func newServer(t *testing.T, b store.Bulk) http.Handler {
	t.Helper()
	return New(seeded(t, b), func() time.Time { return now }, slog.New(slog.DiscardHandler))
}

func get(t *testing.T, h http.Handler, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func TestErrors(t *testing.T) {
	h := newServer(t, store.Bulk{})
	tests := []struct {
		target string
		status int
		code   string
	}{
		{"/api/history?range=24h", 400, CodeInvalidParameter},
		{"/api/history?ep=&range=24h", 400, CodeInvalidParameter},
		{"/api/history?ep=a", 400, CodeInvalidParameter},
		{"/api/history?ep=a&range=2d", 400, CodeInvalidParameter},
		{"/api/history?ep=nope&range=2d", 400, CodeInvalidParameter}, // range is checked first, like the mock
		{"/api/history?ep=nope&range=24h", 404, CodeEndpointNotFound},
		{"/api/daily?days=abc", 400, CodeInvalidParameter},
		{"/api/daily?days=0", 400, CodeInvalidParameter},
		{"/api/daily?days=91", 400, CodeInvalidParameter},
		{"/api/daily?days=%2B5", 400, CodeInvalidParameter},
		{"/api/daily?days=-1", 400, CodeInvalidParameter},
		{"/api/daily?days=", 400, CodeInvalidParameter},
		{"/api/daily?days=1.5", 400, CodeInvalidParameter},
		{"/api/daily?days=99999999999999999999", 400, CodeInvalidParameter},
		{"/api/incidents?limit=0", 400, CodeInvalidParameter},
		{"/api/incidents?limit=101", 400, CodeInvalidParameter},
		{"/api/incidents?ep=nope", 404, CodeEndpointNotFound},
		{"/api/incidents?ep=", 404, CodeEndpointNotFound},
		{"/api/x", 404, CodeNotFound},
		{"/api", 404, CodeNotFound},
		{"/", 404, CodeNotFound},
		{"/status.json", 404, CodeNotFound},
	}
	for _, tt := range tests {
		rec := get(t, h, tt.target)
		body := decode[contract.ApiErrorBody](t, rec)
		if rec.Code != tt.status || body.Error.Code != tt.code || body.Error.Message == "" {
			t.Errorf("%s: %d %+v, want %d %s", tt.target, rec.Code, body, tt.status, tt.code)
		}
		if rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Content-Type") != "application/json" {
			t.Errorf("%s: headers %v", tt.target, rec.Header())
		}
	}
}

func TestUnknownEndpointMessageDoesNotEchoArbitraryInput(t *testing.T) {
	h := newServer(t, store.Bulk{})
	rec := get(t, h, "/api/history?range=24h&ep=%3Cscript%3E")
	if body := decode[contract.ApiErrorBody](t, rec); strings.Contains(body.Error.Message, "script") {
		t.Errorf("message = %q", body.Error.Message)
	}
	rec = get(t, h, "/api/history?range=24h&ep=gone")
	if body := decode[contract.ApiErrorBody](t, rec); body.Error.Message != `unknown endpoint "gone"` {
		t.Errorf("message = %q", body.Error.Message)
	}
}

func TestMethods(t *testing.T) {
	h := newServer(t, store.Bulk{})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/daily", strings.NewReader("{}")))
	if rec.Code != 405 || rec.Header().Get("Allow") != "GET, HEAD" || decode[contract.ApiErrorBody](t, rec).Error.Code != CodeMethodNotAllowed {
		t.Errorf("POST: %d %v %s", rec.Code, rec.Header(), rec.Body)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, "/api/daily?days=3", nil))
	if rec.Code != 200 || rec.Body.Len() != 0 || rec.Header().Get("Content-Length") == "0" || rec.Header().Get("Cache-Control") != CacheDaily {
		t.Errorf("HEAD: %d, %d bytes, %v", rec.Code, rec.Body.Len(), rec.Header())
	}
}

func TestEmptyResponsesUseEmptyArrays(t *testing.T) {
	h := newServer(t, store.Bulk{})
	for target, want := range map[string]string{
		"/api/history?ep=a&range=24h": `"points":[]`,
		"/api/incidents":              `{"incidents":[]}`,
		"/api/daily?days=1":           `{"endpoints":[{"id":"a","days":[{"date":"2026-12-20","uptime":null}]},{"id":"b","days":[{"date":"2026-12-20","uptime":null}]}]}`,
	} {
		if rec := get(t, h, target); rec.Code != 200 || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: %d %s", target, rec.Code, rec.Body)
		}
	}
}

func TestHistory(t *testing.T) {
	var checks []monitor.CheckResult
	for at := now.Add(-25 * time.Hour); at.Before(now); at = at.Add(time.Minute) {
		ok := at.Minute()%10 != 0 // one failure every 10 minutes
		checks = append(checks, monitor.CheckResult{EndpointID: "a", At: at.Truncate(time.Second), OK: ok, Latency: 100 * time.Millisecond})
	}
	hourly := map[string][]store.TimedRollup{}
	for h := monitor.HourStart(now.Add(-31 * 24 * time.Hour)); !h.After(now); h = h.Add(time.Hour) {
		hourly["a"] = append(hourly["a"], store.TimedRollup{Start: h, Rollup: monitor.Rollup{Total: 60, Up: 60, LatencySumMs: 60 * 80}})
	}
	daily := map[string][]store.DatedRollup{}
	for d := now.AddDate(-1, 0, -5); !d.After(now); d = d.AddDate(0, 0, 1) {
		daily["a"] = append(daily["a"], store.DatedRollup{Date: monitor.DayOf(d), Rollup: monitor.Rollup{Total: 1440, Up: 1440, LatencySumMs: 1440 * 90}})
	}
	h := newServer(t, store.Bulk{Checks: checks, Hourly: hourly, Daily: daily})

	tests := []struct {
		rng        contract.HistoryRange
		resolution contract.HistoryResolution
		points     int
		first      time.Time
		step       time.Duration
	}{
		// ceil((now−span)/step)·step, and every step up to now has data.
		{"24h", "raw", 288, time.Date(2026, 12, 19, 10, 20, 0, 0, time.UTC), 5 * time.Minute},
		{"7d", "hour", 168, time.Date(2026, 12, 13, 11, 0, 0, 0, time.UTC), time.Hour},
		{"30d", "hour", 240, time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 3 * time.Hour},
		{"1y", "day", 182, time.Date(2025, 12, 22, 0, 0, 0, 0, time.UTC), 48 * time.Hour}, // epoch-aligned 2-day steps
	}
	for _, tt := range tests {
		rec := get(t, h, "/api/history?ep=a&range="+string(tt.rng))
		if rec.Code != 200 || rec.Header().Get("Cache-Control") != CacheHistory {
			t.Fatalf("%s: %d %v", tt.rng, rec.Code, rec.Header())
		}
		res := decode[contract.HistoryResponse](t, rec)
		if res.EndpointID != "a" || res.Range != tt.rng || res.Resolution != tt.resolution || len(res.Points) != tt.points {
			t.Errorf("%s: %s %s %s, %d points, want %s and %d", tt.rng, res.EndpointID, res.Range, res.Resolution, len(res.Points), tt.resolution, tt.points)
			continue
		}
		if !res.Points[0].T.Equal(tt.first) {
			t.Errorf("%s: first point at %s, want %s", tt.rng, res.Points[0].T, tt.first)
		}
		for i := 1; i < len(res.Points); i++ {
			if res.Points[i].T.Sub(res.Points[i-1].T) != tt.step {
				t.Fatalf("%s: points %d and %d are %s apart", tt.rng, i-1, i, res.Points[i].T.Sub(res.Points[i-1].T))
			}
		}
	}

	// A 24h point covering one failure in five checks.
	res := decode[contract.HistoryResponse](t, get(t, h, "/api/history?ep=a&range=24h"))
	p := res.Points[len(res.Points)-4] // 10:00–10:05
	if !p.T.Equal(time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)) || p.Uptime != 0.8 || p.LatencyMs == nil || *p.LatencyMs != 100 {
		t.Errorf("point = %+v", p)
	}
}

func TestHistoryLatencyIsNullWhenAllFailed(t *testing.T) {
	h := newServer(t, store.Bulk{Checks: []monitor.CheckResult{
		{EndpointID: "a", At: now.Add(-time.Minute).Truncate(time.Second), Latency: 10 * time.Second},
	}})
	if body := get(t, h, "/api/history?ep=a&range=24h").Body.String(); !strings.Contains(body, `"uptime":0,"latencyMs":null`) {
		t.Errorf("body = %s", body)
	}
}

func TestDaily(t *testing.T) {
	h := newServer(t, store.Bulk{Daily: map[string][]store.DatedRollup{
		"a": {
			{Date: "2026-12-17", Rollup: monitor.Rollup{Total: 1, Up: 1}}, // before the window
			{Date: "2026-12-18", Rollup: monitor.Rollup{Total: 1440, Up: 1439}},
			{Date: "2026-12-20", Rollup: monitor.Rollup{Total: 617, Up: 617}},
		},
		"retired": {{Date: "2026-12-20", Rollup: monitor.Rollup{Total: 1, Up: 1}}},
	}})
	rec := get(t, h, "/api/daily?days=3")
	if rec.Header().Get("Cache-Control") != CacheDaily {
		t.Errorf("Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
	res := decode[contract.DailyResponse](t, rec)
	if len(res.Endpoints) != 2 || res.Endpoints[0].ID != "a" || res.Endpoints[1].ID != "b" {
		t.Fatalf("endpoints = %+v", res.Endpoints)
	}
	got, _ := json.Marshal(res.Endpoints[0].Days)
	want := `[{"date":"2026-12-18","uptime":0.9993},{"date":"2026-12-19","uptime":null},{"date":"2026-12-20","uptime":1}]`
	if string(got) != want {
		t.Errorf("days = %s\nwant   %s", got, want)
	}
	if res := decode[contract.DailyResponse](t, get(t, h, "/api/daily")); len(res.Endpoints[0].Days) != 90 || res.Endpoints[0].Days[0].Date != "2026-09-22" {
		t.Errorf("default days: %d from %s", len(res.Endpoints[0].Days), res.Endpoints[0].Days[0].Date)
	}
}

func TestIncidents(t *testing.T) {
	at := func(m int) time.Time { return now.Add(time.Duration(-m) * time.Minute).Truncate(time.Second) }
	end := at(50)
	h := newServer(t, store.Bulk{Incidents: []monitor.Incident{
		{EndpointID: "a", StartedAt: at(90), EndedAt: &end, Reason: "HTTP 502 Bad Gateway"},
		{EndpointID: "b", StartedAt: at(30), Reason: "Connection refused"},
		{EndpointID: "a", StartedAt: at(2000), EndedAt: ptr(at(1990)), Reason: "Timed out after 10s"},
	}})

	rec := get(t, h, "/api/incidents?limit=2")
	if rec.Header().Get("Cache-Control") != CacheIncidents {
		t.Errorf("Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
	res := decode[contract.IncidentsResponse](t, rec)
	if len(res.Incidents) != 2 || res.Incidents[0].EndpointID != "b" || res.Incidents[1].EndpointID != "a" {
		t.Fatalf("incidents = %+v", res.Incidents)
	}
	if b := res.Incidents[0]; b.EndedAt != nil || b.DurationSec != nil {
		t.Errorf("ongoing incident = %+v", b)
	}
	if a := res.Incidents[1]; a.DurationSec == nil || *a.DurationSec != 40*60 || !a.EndedAt.Equal(end) {
		t.Errorf("closed incident = %+v", a)
	}
	if res := decode[contract.IncidentsResponse](t, get(t, h, "/api/incidents?ep=a")); len(res.Incidents) != 2 || res.Incidents[1].Reason != "Timed out after 10s" {
		t.Errorf("ep=a: %+v", res.Incidents)
	}
}

type failingReader struct{ store.Reader }

func (failingReader) Incidents(context.Context, string, int) ([]monitor.Incident, error) {
	return nil, errors.New("ProvisionedThroughputExceededException: secret detail")
}

func (failingReader) HourlyRollups(context.Context, string, time.Time, time.Time) ([]store.TimedRollup, error) {
	panic("boom")
}

func TestInternalErrorsHideDetails(t *testing.T) {
	var logs strings.Builder
	h := New(failingReader{seeded(t, store.Bulk{})}, func() time.Time { return now }, slog.New(slog.NewTextHandler(&logs, nil)))
	for _, target := range []string{"/api/incidents", "/api/history?ep=a&range=7d"} {
		rec := get(t, h, target)
		body := decode[contract.ApiErrorBody](t, rec)
		if rec.Code != 500 || body.Error.Code != CodeInternal || strings.Contains(rec.Body.String(), "secret") || strings.Contains(rec.Body.String(), "boom") {
			t.Errorf("%s: %d %s", target, rec.Code, rec.Body)
		}
	}
	if !strings.Contains(logs.String(), "secret detail") || !strings.Contains(logs.String(), "boom") {
		t.Errorf("errors not logged: %s", logs.String())
	}
}

// countingReader counts EndpointIDs calls and can fail them.
type countingReader struct {
	store.Reader
	calls int
	err   error
}

func (c *countingReader) EndpointIDs(ctx context.Context) ([]string, error) {
	c.calls++
	if c.err != nil {
		return nil, c.err
	}
	return c.Reader.EndpointIDs(ctx)
}

func TestKnownEndpointsComeFromTheStoreAndAreCached(t *testing.T) {
	st := seeded(t, store.Bulk{})
	reader := &countingReader{Reader: st}
	clock := now
	h := New(reader, func() time.Time { return clock }, slog.New(slog.DiscardHandler))

	if rec := get(t, h, "/api/history?ep=a&range=24h"); rec.Code != 200 {
		t.Fatalf("known endpoint: %d %s", rec.Code, rec.Body)
	}
	// A new endpoint's first state: unknown until the cache expires.
	if err := st.SaveState(context.Background(), monitor.NewState("c", now)); err != nil {
		t.Fatal(err)
	}
	if rec := get(t, h, "/api/history?ep=c&range=24h"); rec.Code != 404 {
		t.Fatalf("within the TTL: %d", rec.Code)
	}
	if reader.calls != 1 {
		t.Errorf("EndpointIDs calls = %d, want 1 (cached)", reader.calls)
	}
	clock = clock.Add(EndpointCacheTTL)
	if rec := get(t, h, "/api/history?ep=c&range=24h"); rec.Code != 200 {
		t.Fatalf("after the TTL: %d %s", rec.Code, rec.Body)
	}
	if res := decode[contract.DailyResponse](t, get(t, h, "/api/daily?days=1")); len(res.Endpoints) != 3 || res.Endpoints[2].ID != "c" {
		t.Errorf("daily endpoints = %+v", res.Endpoints)
	}

	// A failed refresh is a 500 and isn't cached.
	clock = clock.Add(EndpointCacheTTL)
	reader.err = errors.New("ProvisionedThroughputExceededException")
	if rec := get(t, h, "/api/incidents?ep=a"); rec.Code != 500 {
		t.Errorf("failed refresh: %d", rec.Code)
	}
	reader.err = nil
	if rec := get(t, h, "/api/incidents?ep=a"); rec.Code != 200 {
		t.Errorf("after recovery: %d %s", rec.Code, rec.Body)
	}
}

// The Lambda path: lambdaurl turns a function URL event into a request for the same handler.
func TestLambdaURLAdapter(t *testing.T) {
	end := now.Add(-time.Hour).Truncate(time.Second)
	h := newServer(t, store.Bulk{Incidents: []monitor.Incident{{EndpointID: "a", StartedAt: end.Add(-time.Minute), EndedAt: &end, Reason: "x"}}})
	invoke := lambdaurl.Wrap(h)

	for _, tt := range []struct {
		path, query string
		status      int
		cache       string
		contains    string
	}{
		{"/api/incidents", "limit=5&ep=a", 200, CacheIncidents, `"durationSec":60`},
		{"/api/daily", "days=abc", 400, CacheError, `"code":"invalid_parameter"`},
		{"/api/nope", "", 404, CacheError, `"code":"not_found"`},
	} {
		req := &events.LambdaFunctionURLRequest{
			RawPath:        tt.path,
			RawQueryString: tt.query,
			Headers:        map[string]string{"accept": "application/json"},
			RequestContext: events.LambdaFunctionURLRequestContext{
				HTTP: events.LambdaFunctionURLRequestContextHTTPDescription{Method: http.MethodGet, Path: tt.path, SourceIP: "203.0.113.9"},
			},
		}
		resp, err := invoke(context.Background(), req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != tt.status || resp.Headers["Cache-Control"] != tt.cache || resp.Headers["Content-Type"] != "application/json" ||
			!strings.Contains(string(body), tt.contains) {
			t.Errorf("%s?%s: %d %v %s", tt.path, tt.query, resp.StatusCode, resp.Headers, body)
		}
	}
}

func ptr[T any](v T) *T { return &v }
