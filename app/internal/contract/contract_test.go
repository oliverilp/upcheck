package contract

import (
	"encoding/json"
	"testing"
	"time"
)

var ts = Time(time.Date(2026, 12, 20, 12, 30, 15, 999_000_000, time.FixedZone("EET", 2*3600)))

func ptr[T any](v T) *T { return &v }

func TestWireFormat(t *testing.T) {
	errBody := ApiErrorBody{}
	errBody.Error.Code = "invalid_parameter"
	errBody.Error.Message = "range must be one of 24h, 7d, 30d, 1y"

	tests := map[string]struct {
		value any
		want  string
	}{
		"status snapshot": {
			StatusSnapshot{
				GeneratedAt: ts, Overall: OverallStatusDegraded,
				Site: Site{Title: "Example Status", Description: "Uptime of Example's services.", LogoURL: ptr("/logo.svg")},
				Endpoints: []EndpointSummary{{
					ID: "website", Name: "Website", Group: "Public", Status: EndpointStatusDown,
					Since: ts, LastCheckedAt: ts, LatencyMs: 123, Uptime24h: 0.9993,
				}},
			},
			`{"generatedAt":"2026-12-20T10:30:15Z","overall":"degraded","site":{"title":"Example Status","description":"Uptime of Example's services.","logoUrl":"/logo.svg"},"endpoints":[{"id":"website","name":"Website","group":"Public","status":"down","since":"2026-12-20T10:30:15Z","lastCheckedAt":"2026-12-20T10:30:15Z","latencyMs":123,"uptime24h":0.9993}]}`,
		},
		"empty snapshot": {
			StatusSnapshot{GeneratedAt: ts, Overall: OverallStatusOperational, Site: Site{Title: "upcheck"}, Endpoints: []EndpointSummary{}},
			`{"generatedAt":"2026-12-20T10:30:15Z","overall":"operational","site":{"title":"upcheck","description":"","logoUrl":null},"endpoints":[]}`,
		},
		"history with a null latency": {
			HistoryResponse{EndpointID: "website", Range: HistoryRange24h, Resolution: HistoryResolutionRaw, Points: []HistoryPoint{
				{T: ts, Uptime: 1, LatencyMs: ptr(85)},
				{T: ts, Uptime: 0, LatencyMs: nil},
			}},
			`{"endpointId":"website","range":"24h","resolution":"raw","points":[{"t":"2026-12-20T10:30:15Z","uptime":1,"latencyMs":85},{"t":"2026-12-20T10:30:15Z","uptime":0,"latencyMs":null}]}`,
		},
		"daily with a day without data": {
			DailyResponse{Endpoints: []DailyEndpoint{{ID: "website", Days: []DailyUptime{
				{Date: "2026-12-19", Uptime: nil},
				{Date: "2026-12-20", Uptime: ptr(0.75)},
			}}}},
			`{"endpoints":[{"id":"website","days":[{"date":"2026-12-19","uptime":null},{"date":"2026-12-20","uptime":0.75}]}]}`,
		},
		"ongoing and closed incidents": {
			IncidentsResponse{Incidents: []Incident{
				{EndpointID: "website", StartedAt: ts, Reason: "Connection refused"},
				{EndpointID: "website", StartedAt: ts, EndedAt: ptr(ts.Add(290 * time.Second)), DurationSec: ptr(int64(290)), Reason: "HTTP 502 Bad Gateway"},
			}},
			`{"incidents":[{"endpointId":"website","startedAt":"2026-12-20T10:30:15Z","endedAt":null,"durationSec":null,"reason":"Connection refused"},{"endpointId":"website","startedAt":"2026-12-20T10:30:15Z","endedAt":"2026-12-20T10:35:05Z","durationSec":290,"reason":"HTTP 502 Bad Gateway"}]}`,
		},
		"no incidents": {
			IncidentsResponse{Incidents: []Incident{}},
			`{"incidents":[]}`,
		},
		"error body": {
			errBody,
			`{"error":{"code":"invalid_parameter","message":"range must be one of 24h, 7d, 30d, 1y"}}`,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, err := json.Marshal(tt.value)
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != tt.want {
				t.Errorf("\ngot  %s\nwant %s", got, tt.want)
			}
		})
	}
}

func TestTimeIsUTCWholeSeconds(t *testing.T) {
	if ts.Location() != time.UTC || ts.Nanosecond() != 0 {
		t.Fatalf("Time() = %s", ts)
	}
}
