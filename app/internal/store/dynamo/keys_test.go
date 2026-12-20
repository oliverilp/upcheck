package dynamo

import (
	"reflect"
	"sort"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/monitor"
)

var t0 = time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

func TestKeys(t *testing.T) {
	tests := map[string]string{
		endpointPK("website"):     "EP#website",
		checkSK(t0):               "C#1797760800",
		hourSK(t0):                "H#1797760800",
		daySK("2026-12-20"):       "D#2026-12-20",
		epIncidentSK(t0):          "I#1797760800",
		incidentSK(t0, "website"): "1797760800#website",
		checkSK(time.Unix(42, 0)): "C#0000000042", // fixed width even for tiny values
	}
	for got, want := range tests {
		if got != want {
			t.Errorf("key = %q, want %q", got, want)
		}
	}
}

func TestSortKeysSortLikeTime(t *testing.T) {
	times := []time.Time{t0, time.Unix(999_999_999, 0), t0.Add(time.Second), time.Unix(5, 0), t0.Add(-time.Hour)}
	keys := make([]string, len(times))
	for i, tm := range times {
		keys[i] = checkSK(tm)
	}
	sort.Strings(keys)
	sort.Slice(times, func(i, j int) bool { return times[i].Before(times[j]) })
	for i, tm := range times {
		if keys[i] != checkSK(tm) {
			t.Fatalf("string order differs from time order at %d: %v", i, keys)
		}
	}
}

func TestItemsRoundTrip(t *testing.T) {
	check := monitor.CheckResult{EndpointID: "a", At: t0, OK: false, Latency: 1500 * time.Millisecond, StatusCode: 502, Reason: "HTTP 502 Bad Gateway"}
	it := newCheckItem(check)
	if it.TTL != t0.Add(14*24*time.Hour).Unix() {
		t.Errorf("check TTL = %d", it.TTL)
	}
	if got := it.result("a"); got != check {
		t.Errorf("check round trip = %+v", got)
	}

	st := monitor.State{
		EndpointID: "a", Status: monitor.StatusDown, Since: t0, LastOK: false, Streak: 4,
		StreakSince: t0, LastCheckedAt: t0.Add(3 * time.Minute), LastLatency: 10 * time.Second, LastReason: "Timed out after 10s",
	}
	if got := newStateItem(st).state(); got != st {
		t.Errorf("state round trip = %+v", got)
	}

	end := t0.Add(time.Hour)
	inc := monitor.Incident{EndpointID: "a", StartedAt: t0, EndedAt: &end, Reason: "Connection refused"}
	global, perEndpoint := incidentItems(inc)
	if global.PK != "INC" || global.SK != "1797760800#a" || perEndpoint.PK != "EP#a" || perEndpoint.SK != "I#1797760800" {
		t.Errorf("incident keys = %s/%s and %s/%s", global.PK, global.SK, perEndpoint.PK, perEndpoint.SK)
	}
	for _, it := range []incidentItem{global, perEndpoint} {
		if got := it.incident(); !reflect.DeepEqual(got, inc) {
			t.Errorf("incident round trip = %+v", got)
		}
	}
}

func TestUnixSK(t *testing.T) {
	if got := unixSK("H#1797760800", hourPrefix); !got.Equal(t0) {
		t.Errorf("unixSK = %s", got)
	}
	if got := unixSK("H#17977x", hourPrefix); !got.IsZero() {
		t.Errorf("malformed key gave %s", got)
	}
}
