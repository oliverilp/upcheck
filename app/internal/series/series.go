// Package series turns stored checks and rollups into history chart points: it picks the
// source and bucket size for each range and downsamples to at most MaxPoints points.
package series

import (
	"sort"
	"time"

	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
)

// MaxPoints is the most points a history response may hold (contract v1).
const MaxPoints = 300

// Spec says how one history range is built.
type Spec struct {
	Range contract.HistoryRange
	// Span is how far back the range reaches from now.
	Span time.Duration
	// Step is the bucket size of the returned points, a multiple of the source resolution.
	Step       time.Duration
	Resolution contract.HistoryResolution
}

const day = 24 * time.Hour

// The same steps as the frontend's mock fixtures: 288, 168, 240 and 183 points.
var specs = map[contract.HistoryRange]Spec{
	contract.HistoryRange24h: {contract.HistoryRange24h, day, 5 * time.Minute, contract.HistoryResolutionRaw},
	contract.HistoryRange7d:  {contract.HistoryRange7d, 7 * day, time.Hour, contract.HistoryResolutionHour},
	contract.HistoryRange30d: {contract.HistoryRange30d, 30 * day, 3 * time.Hour, contract.HistoryResolutionHour},
	contract.HistoryRange1y:  {contract.HistoryRange1y, 365 * day, 2 * day, contract.HistoryResolutionDay},
}

// SpecFor returns the spec of a range; false for an unknown range.
func SpecFor(r contract.HistoryRange) (Spec, bool) {
	s, ok := specs[r]
	return s, ok
}

// From is the start of the range at now: the first step boundary (aligned to the Unix
// epoch) at or after now−Span. Data before it is not shown.
func (s Spec) From(now time.Time) time.Time {
	return ceilTo(now.Add(-s.Span), s.Step)
}

// Bucket is stored data that starts at Start: one raw check, an hourly rollup or a daily
// rollup.
type Bucket struct {
	Start time.Time
	monitor.Rollup
}

// Downsample merges buckets into steps aligned to the Unix epoch, starting at from.
// Buckets before from are dropped, steps without checks are skipped, uptime is rounded to
// 4 decimal places and latency is null when no check in the step succeeded. Points come
// out oldest first, and never more than MaxPoints of them (the newest are kept).
func Downsample(in []Bucket, from time.Time, step time.Duration) []contract.HistoryPoint {
	stepSec := int64(step / time.Second)
	fromSec := from.Unix()
	byStep := map[int64]monitor.Rollup{}
	for _, b := range in {
		sec := b.Start.Unix()
		if sec < fromSec {
			continue
		}
		k := sec - mod(sec, stepSec)
		byStep[k] = byStep[k].Add(b.Rollup)
	}

	keys := make([]int64, 0, len(byStep))
	for k := range byStep {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	if len(keys) > MaxPoints {
		keys = keys[len(keys)-MaxPoints:]
	}

	points := make([]contract.HistoryPoint, 0, len(keys))
	for _, k := range keys {
		r := byStep[k]
		uptime, ok := r.Uptime()
		if !ok {
			continue
		}
		p := contract.HistoryPoint{T: time.Unix(k, 0).UTC(), Uptime: monitor.Round4(uptime)}
		if ms, ok := r.MeanLatencyMs(); ok {
			p.LatencyMs = &ms
		}
		points = append(points, p)
	}
	return points
}

// FromChecks turns raw checks into one-check buckets.
func FromChecks(checks []monitor.CheckResult) []Bucket {
	out := make([]Bucket, len(checks))
	for i, c := range checks {
		out[i] = Bucket{Start: c.At, Rollup: monitor.RollupOf(c)}
	}
	return out
}

func ceilTo(t time.Time, step time.Duration) time.Time {
	stepSec := int64(step / time.Second)
	sec := t.Unix()
	if t.Nanosecond() > 0 {
		sec++
	}
	if m := mod(sec, stepSec); m != 0 {
		sec += stepSec - m
	}
	return time.Unix(sec, 0).UTC()
}

func mod(a, b int64) int64 {
	m := a % b
	if m < 0 {
		m += b
	}
	return m
}
