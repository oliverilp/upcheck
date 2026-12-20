package contract

import "time"

// OverallStatus is one of the OverallStatus* constants.
type OverallStatus string

// OverallStatus summarises every endpoint in status.json.
const (
	OverallStatusOperational OverallStatus = "operational"
	OverallStatusDegraded    OverallStatus = "degraded"
	OverallStatusOutage      OverallStatus = "outage"
)

// EndpointStatus is one of the EndpointStatus* constants.
type EndpointStatus string

// EndpointStatus is the flap-protected status of one endpoint.
const (
	EndpointStatusUp      EndpointStatus = "up"
	EndpointStatusDown    EndpointStatus = "down"
	EndpointStatusUnknown EndpointStatus = "unknown"
)

// EndpointSummary is one endpoint in `GET /status.json`. Timestamps are RFC 3339.
type EndpointSummary struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Group         string         `json:"group"`
	Status        EndpointStatus `json:"status"`
	Since         time.Time      `json:"since"`
	LastCheckedAt time.Time      `json:"lastCheckedAt"`
	LatencyMs     int            `json:"latencyMs"`
	// 0..1
	Uptime24h float64 `json:"uptime24h"`
}

// Site is the status page's branding from config.yaml, so one web build serves every
// deployment.
type Site struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	// An http(s) URL or a path on the status page's origin; null shows the default mark.
	LogoURL *string `json:"logoUrl" tstype:"string | null,required"`
}

// StatusSnapshot is `GET /status.json`, written by the checker every minute.
type StatusSnapshot struct {
	GeneratedAt time.Time         `json:"generatedAt"`
	Overall     OverallStatus     `json:"overall"`
	Site        Site              `json:"site"`
	Endpoints   []EndpointSummary `json:"endpoints"`
}

// HistoryRange is one of the HistoryRange* constants.
type HistoryRange string

// HistoryRange is the `range` parameter of /api/history.
const (
	HistoryRange24h HistoryRange = "24h"
	HistoryRange7d  HistoryRange = "7d"
	HistoryRange30d HistoryRange = "30d"
	HistoryRange1y  HistoryRange = "1y"
)

// HistoryResolution is one of the HistoryResolution* constants.
type HistoryResolution string

// HistoryResolution says which stored data a history response was built from.
const (
	HistoryResolutionRaw  HistoryResolution = "raw"
	HistoryResolutionHour HistoryResolution = "hour"
	HistoryResolutionDay  HistoryResolution = "day"
)

// HistoryPoint is one bucket of a history chart.
type HistoryPoint struct {
	T time.Time `json:"t"`
	// 0..1
	Uptime    float64 `json:"uptime"`
	LatencyMs *int    `json:"latencyMs" tstype:"number | null,required"`
}

// HistoryResponse is `GET /api/history?ep=<id>&range=24h|7d|30d|1y` (at most 300 points).
type HistoryResponse struct {
	EndpointID string            `json:"endpointId"`
	Range      HistoryRange      `json:"range"`
	Resolution HistoryResolution `json:"resolution"`
	Points     []HistoryPoint    `json:"points"`
}

// DailyUptime is one day of one endpoint.
type DailyUptime struct {
	// YYYY-MM-DD
	Date string `json:"date"`
	// 0..1, or null when there were no checks that day.
	Uptime *float64 `json:"uptime" tstype:"number | null,required"`
}

// DailyEndpoint is the daily uptime of one endpoint, oldest day first.
type DailyEndpoint struct {
	ID   string        `json:"id"`
	Days []DailyUptime `json:"days"`
}

// DailyResponse is `GET /api/daily?days=90` (days is at most 90).
type DailyResponse struct {
	Endpoints []DailyEndpoint `json:"endpoints"`
}

// Incident is one outage of one endpoint; EndedAt and DurationSec are null while it lasts.
type Incident struct {
	EndpointID  string     `json:"endpointId"`
	StartedAt   time.Time  `json:"startedAt"`
	EndedAt     *time.Time `json:"endedAt" tstype:"string | null,required"`
	DurationSec *int64     `json:"durationSec" tstype:"number | null,required"`
	Reason      string     `json:"reason"`
}

// IncidentsResponse is `GET /api/incidents?limit=20&ep=<optional id>` (limit is at most 100).
type IncidentsResponse struct {
	Incidents []Incident `json:"incidents"`
}

// ApiErrorBody is every API error: 400 for invalid parameters, 404 for an unknown endpoint id.
//
//nolint:revive // The name matches the TypeScript contract, and tygo can't rename types.
type ApiErrorBody struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}
