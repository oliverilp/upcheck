// Package devseed generates believable fake history for local development, so the status
// page has something to show before the checker has run for a year. It simulates one check
// per minute for every configured endpoint and runs the results through the real flap
// protection, so incidents, rollups and raw checks agree with each other.
package devseed

import (
	"hash/fnv"
	"math"
	"math/rand/v2"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
)

// How far back each kind of record goes. They cover every API range.
const (
	RawSpan    = 24 * time.Hour
	HourlySpan = 30 * 24 * time.Hour
	DailyDays  = 365
)

var reasons = []string{
	"HTTP 502 Bad Gateway",
	"Timed out after 10s",
	"Connection refused",
	"HTTP 503 Service Unavailable",
	"Connection reset by peer",
}

type outage struct {
	start, end time.Time
	reason     string
}

// Generate returns a year of history for cfg's endpoints, ending at now. The same config
// and now always give the same data. No outage is ongoing at now.
func Generate(cfg config.Config, now time.Time) store.Bulk {
	now = now.UTC().Truncate(time.Minute)
	first := now.Truncate(24*time.Hour).AddDate(0, 0, -(DailyDays - 1))
	th := monitor.Thresholds{Failure: cfg.Alerting.FailureThreshold, Recovery: cfg.Alerting.RecoveryThreshold}
	b := store.Bulk{
		Hourly: map[string][]store.TimedRollup{},
		Daily:  map[string][]store.DatedRollup{},
	}

	for _, ep := range cfg.Endpoints {
		rng := rand.New(rand.NewPCG(seed(ep.ID), 42)) //nolint:gosec // fake data; determinism is the point
		outages := makeOutages(rng, first, now)
		baseMs := 30 + float64(seed(ep.ID)%250)

		state := monitor.NewState(ep.ID, first)
		hourly := map[int64]monitor.Rollup{}
		daily := map[string]monitor.Rollup{}
		var hourKeys []int64
		var dayKeys []string

		for t := first; t.Before(now); t = t.Add(time.Minute) {
			r := monitor.CheckResult{EndpointID: ep.ID, At: t, OK: true, StatusCode: 200}
			if o, down := within(outages, t); down {
				r.OK, r.Reason = false, o.reason
				r.StatusCode = statusOf(o.reason)
			} else if rng.Float64() < 0.0004 { // a lone failed check now and then: no incident
				r.OK, r.Reason, r.StatusCode = false, "Timed out after 10s", 0
			}
			r.Latency = latency(rng, baseMs, t, r)

			var tr *monitor.Transition
			state, tr = monitor.Evaluate(state, r, th)
			if tr != nil {
				b.Incidents = applyTransition(b.Incidents, *tr)
			}

			roll := monitor.RollupOf(r)
			day := monitor.DayOf(t)
			if _, ok := daily[day]; !ok {
				dayKeys = append(dayKeys, day)
			}
			daily[day] = daily[day].Add(roll)
			if !t.Before(now.Add(-HourlySpan)) {
				h := monitor.HourStart(t).Unix()
				if _, ok := hourly[h]; !ok {
					hourKeys = append(hourKeys, h)
				}
				hourly[h] = hourly[h].Add(roll)
			}
			if !t.Before(now.Add(-RawSpan)) {
				b.Checks = append(b.Checks, r)
			}
		}

		for _, h := range hourKeys {
			b.Hourly[ep.ID] = append(b.Hourly[ep.ID], store.TimedRollup{Start: time.Unix(h, 0).UTC(), Rollup: hourly[h]})
		}
		for _, d := range dayKeys {
			b.Daily[ep.ID] = append(b.Daily[ep.ID], store.DatedRollup{Date: d, Rollup: daily[d]})
		}
		b.States = append(b.States, state)
	}
	return b
}

// makeOutages picks a handful of outages over the year, ending at least two hours before
// now, plus one in the last week so the short ranges have something to show.
func makeOutages(rng *rand.Rand, first, now time.Time) []outage {
	span := now.Add(-2*time.Hour).Sub(first) - 3*time.Hour
	n := 4 + rng.IntN(6)
	out := make([]outage, 0, n+1)
	for range n {
		start := first.Add(time.Duration(rng.Int64N(int64(span)))).Truncate(time.Minute)
		out = append(out, outage{start, start.Add(duration(rng)), reasons[rng.IntN(len(reasons))]})
	}
	recent := now.Add(-time.Duration(3+rng.IntN(6*24)) * time.Hour).Truncate(time.Minute)
	out = append(out, outage{recent, recent.Add(duration(rng)), reasons[rng.IntN(len(reasons))]})
	return out
}

// duration is 2 minutes to 2 hours, mostly short.
func duration(rng *rand.Rand) time.Duration {
	minutes := 2 + int(math.Min(118, rng.ExpFloat64()*20))
	return time.Duration(minutes) * time.Minute
}

func within(outages []outage, t time.Time) (outage, bool) {
	for _, o := range outages {
		if !t.Before(o.start) && t.Before(o.end) {
			return o, true
		}
	}
	return outage{}, false
}

func statusOf(reason string) int {
	switch reason {
	case "HTTP 502 Bad Gateway":
		return 502
	case "HTTP 503 Service Unavailable":
		return 503
	}
	return 0
}

// latency follows a daily curve with noise; failed checks take as long as they failed for.
func latency(rng *rand.Rand, baseMs float64, t time.Time, r monitor.CheckResult) time.Duration {
	switch {
	case r.Reason == "Timed out after 10s":
		return 10 * time.Second
	case !r.OK && r.StatusCode == 0:
		return time.Duration(1+rng.IntN(20)) * time.Millisecond
	}
	hour := float64(t.Hour()) + float64(t.Minute())/60
	daily := 1 + 0.25*math.Sin((hour-14)/24*2*math.Pi)
	ms := baseMs*daily + rng.NormFloat64()*baseMs*0.08
	if rng.Float64() < 0.01 {
		ms *= 3 // the odd slow response
	}
	return time.Duration(math.Max(1, ms)) * time.Millisecond
}

func applyTransition(incs []monitor.Incident, tr monitor.Transition) []monitor.Incident {
	if tr.Opens() {
		return append(incs, monitor.Incident{EndpointID: tr.EndpointID, StartedAt: tr.IncidentStart, Reason: tr.Reason})
	}
	for i := len(incs) - 1; i >= 0; i-- {
		if incs[i].EndpointID == tr.EndpointID && incs[i].StartedAt.Equal(tr.IncidentStart) {
			end := tr.At
			incs[i].EndedAt = &end
			break
		}
	}
	return incs
}

func seed(id string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(id))
	return h.Sum64()
}
