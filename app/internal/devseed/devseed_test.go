package devseed

import (
	"reflect"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
)

var now = time.Date(2026, 12, 20, 10, 17, 30, 0, time.UTC)

func cfg(t *testing.T) config.Config {
	t.Helper()
	c, err := config.Parse([]byte(`
endpoints:
  - {id: a, name: A, group: G, url: "https://a.example.com"}
  - {id: b, name: B, group: G, url: "https://b.example.com"}
`))
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestGenerateCoversEveryRangeConsistently(t *testing.T) {
	b := Generate(cfg(t), now)

	if len(b.States) != 2 || len(b.Daily["a"]) != DailyDays || len(b.Hourly["a"]) < 30*24 {
		t.Fatalf("states %d, daily %d, hourly %d", len(b.States), len(b.Daily["a"]), len(b.Hourly["a"]))
	}
	rawA := 0
	var rawSum monitor.Rollup
	for _, c := range b.Checks {
		if c.EndpointID == "a" {
			rawA++
			if !c.At.Before(time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)) {
				rawSum = rawSum.Add(monitor.RollupOf(c))
			}
		}
	}
	if rawA != 24*60 {
		t.Errorf("raw checks of a = %d, want %d", rawA, 24*60)
	}
	// The current hour's rollup equals the sum of its raw checks.
	last := b.Hourly["a"][len(b.Hourly["a"])-1]
	if !last.Start.Equal(time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)) || last.Rollup != rawSum || last.Total != 17 {
		t.Errorf("current hour = %+v, raw sum = %+v", last, rawSum)
	}
	// Days are oldest first and end today.
	if d := b.Daily["a"]; d[0].Date != "2025-12-21" || d[len(d)-1].Date != "2026-12-20" {
		t.Errorf("daily from %s to %s", d[0].Date, d[len(d)-1].Date)
	}

	// Every endpoint had outages; all are over and closed, and state is up.
	byEndpoint := map[string]int{}
	for _, inc := range b.Incidents {
		byEndpoint[inc.EndpointID]++
		if inc.EndedAt == nil || !inc.EndedAt.After(inc.StartedAt) {
			t.Errorf("incident not closed properly: %+v", inc)
		}
	}
	if byEndpoint["a"] < 4 || byEndpoint["b"] < 4 {
		t.Errorf("incidents per endpoint = %v", byEndpoint)
	}
	for _, st := range b.States {
		if st.Status != monitor.StatusUp || !st.LastCheckedAt.Equal(now.Truncate(time.Minute).Add(-time.Minute)) {
			t.Errorf("state = %+v", st)
		}
	}
}

func TestGenerateIsDeterministic(t *testing.T) {
	a, b := Generate(cfg(t), now), Generate(cfg(t), now)
	if !reflect.DeepEqual(a, b) {
		t.Fatal("two runs differ")
	}
}
