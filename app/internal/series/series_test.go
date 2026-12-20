package series

import (
	"math/rand/v2"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
)

// A "now" that isn't on any boundary.
var now = time.Date(2026, 12, 20, 10, 17, 42, 0, time.UTC)

func TestFromMatchesTheMockWindow(t *testing.T) {
	tests := map[contract.HistoryRange]time.Time{
		// ceil((now − span) / step) · step, as in web/src/mocks/fixtures.ts
		contract.HistoryRange24h: time.Date(2026, 12, 19, 10, 20, 0, 0, time.UTC),
		contract.HistoryRange7d:  time.Date(2026, 12, 13, 11, 0, 0, 0, time.UTC),
		contract.HistoryRange30d: time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC),
		// 2-day steps are aligned to the epoch: 2025-12-20 and 2025-12-22 are an even number
		// of days after 1970-01-01, so the window starts at the second.
		contract.HistoryRange1y: time.Date(2025, 12, 22, 0, 0, 0, 0, time.UTC),
	}
	for r, want := range tests {
		s, ok := SpecFor(r)
		if !ok {
			t.Fatalf("no spec for %s", r)
		}
		if got := s.From(now); !got.Equal(want) {
			t.Errorf("%s: From = %s, want %s", r, got, want)
		}
	}
	if _, ok := SpecFor("2d"); ok {
		t.Error("SpecFor(2d) should fail")
	}
}

func TestFromOnABoundaryKeepsIt(t *testing.T) {
	s, _ := SpecFor(contract.HistoryRange7d)
	exact := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	if got := s.From(exact); !got.Equal(exact.Add(-7 * day)) {
		t.Errorf("From = %s", got)
	}
}

func TestDownsampleFullRanges(t *testing.T) {
	tests := []struct {
		r      contract.HistoryRange
		source time.Duration // spacing of the stored buckets
		want   int
	}{
		{contract.HistoryRange24h, time.Minute, 288},
		{contract.HistoryRange7d, time.Hour, 168},
		{contract.HistoryRange30d, time.Hour, 240},
		{contract.HistoryRange1y, day, 182},
	}
	for _, tt := range tests {
		t.Run(string(tt.r), func(t *testing.T) {
			s, _ := SpecFor(tt.r)
			from := s.From(now)
			// Stored data from well before the window up to now, aligned to the source resolution.
			start := now.Add(-s.Span - 2*day).Truncate(tt.source)
			var in []Bucket
			for ts := start; !ts.After(now); ts = ts.Add(tt.source) {
				in = append(in, Bucket{Start: ts, Rollup: monitor.Rollup{Total: 1, Up: 1, LatencySumMs: 100}})
			}
			pts := Downsample(in, from, s.Step)
			if len(pts) != tt.want {
				t.Fatalf("got %d points, want %d", len(pts), tt.want)
			}
			if !pts[0].T.Equal(from) {
				t.Errorf("first point at %s, want %s", pts[0].T, from)
			}
			for i := 1; i < len(pts); i++ {
				if !pts[i].T.After(pts[i-1].T) {
					t.Fatalf("points not ascending at %d", i)
				}
			}
		})
	}
}

func TestDownsampleAggregatesAStep(t *testing.T) {
	from := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	checks := []monitor.CheckResult{
		{At: from, OK: true, Latency: 100 * time.Millisecond},
		{At: from.Add(time.Minute), OK: false, Latency: 10 * time.Second},
		{At: from.Add(2 * time.Minute), OK: true, Latency: 200 * time.Millisecond},
		// Next step: every check failed.
		{At: from.Add(5 * time.Minute), OK: false},
		// Before the window: dropped.
		{At: from.Add(-time.Minute), OK: false},
	}
	pts := Downsample(FromChecks(checks), from, 5*time.Minute)
	if len(pts) != 2 {
		t.Fatalf("got %d points: %+v", len(pts), pts)
	}
	if pts[0].Uptime != 0.6667 || pts[0].LatencyMs == nil || *pts[0].LatencyMs != 150 {
		t.Errorf("first point = %+v (latency %v)", pts[0], pts[0].LatencyMs)
	}
	if pts[1].Uptime != 0 || pts[1].LatencyMs != nil {
		t.Errorf("second point = %+v, want uptime 0 and null latency", pts[1])
	}
}

func TestDownsampleSkipsEmptyStepsAndNeverReturnsNil(t *testing.T) {
	from := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	in := []Bucket{
		{Start: from, Rollup: monitor.Rollup{Total: 1, Up: 1, LatencySumMs: 5}},
		{Start: from.Add(5 * time.Hour), Rollup: monitor.Rollup{Total: 2, Up: 2, LatencySumMs: 10}},
		// A stored bucket with no checks (can't happen, but must not become a point).
		{Start: from.Add(7 * time.Hour), Rollup: monitor.Rollup{}},
	}
	pts := Downsample(in, from, time.Hour)
	if len(pts) != 2 || !pts[1].T.Equal(from.Add(5*time.Hour)) {
		t.Fatalf("got %+v", pts)
	}
	if empty := Downsample(nil, from, time.Hour); empty == nil || len(empty) != 0 {
		t.Fatalf("Downsample(nil) = %#v, want an empty non-nil slice", empty)
	}
}

// Property: whatever the data, no range ever returns more than MaxPoints points.
func TestDownsampleNeverExceedsMaxPoints(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for i := range 200 {
		r := []contract.HistoryRange{"24h", "7d", "30d", "1y"}[i%4]
		s, _ := SpecFor(r)
		n := rng.IntN(5000)
		in := make([]Bucket, n)
		for j := range in {
			offset := time.Duration(rng.Int64N(int64(s.Span + 3*day)))
			in[j] = Bucket{Start: now.Add(-offset), Rollup: monitor.Rollup{Total: 1, Up: rng.Int64N(2)}}
		}
		if pts := Downsample(in, s.From(now), s.Step); len(pts) > MaxPoints {
			t.Fatalf("%s with %d buckets gave %d points", r, n, len(pts))
		}
	}
	// Even a too-small step is capped.
	var in []Bucket
	for j := range 1000 {
		in = append(in, Bucket{Start: now.Add(time.Duration(j) * time.Minute), Rollup: monitor.Rollup{Total: 1, Up: 1}})
	}
	if pts := Downsample(in, now.Add(-time.Hour), time.Minute); len(pts) != MaxPoints {
		t.Fatalf("got %d points, want the newest %d", len(pts), MaxPoints)
	}
}
