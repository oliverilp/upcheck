package dynamo

import (
	"time"

	"github.com/oliverilp/upcheck/app/internal/monitor"
)

// Item shapes. Times are Unix seconds and latencies whole milliseconds.

type checkItem struct {
	PK         string `dynamodbav:"PK"`
	SK         string `dynamodbav:"SK"`
	OK         bool   `dynamodbav:"ok"`
	LatencyMs  int64  `dynamodbav:"latencyMs"`
	StatusCode int    `dynamodbav:"statusCode"`
	Error      string `dynamodbav:"error,omitempty"`
	TTL        int64  `dynamodbav:"ttl"`
}

type rollupItem struct {
	PK           string `dynamodbav:"PK"`
	SK           string `dynamodbav:"SK"`
	Total        int64  `dynamodbav:"total"`
	UpCount      int64  `dynamodbav:"upCount"`
	LatencySumMs int64  `dynamodbav:"latencySumMs"`
	TTL          int64  `dynamodbav:"ttl,omitempty"`
}

type stateItem struct {
	PK            string `dynamodbav:"PK"`
	SK            string `dynamodbav:"SK"`
	Status        string `dynamodbav:"status"`
	Since         int64  `dynamodbav:"since"`
	LastOK        bool   `dynamodbav:"lastOk"`
	Streak        int    `dynamodbav:"streak"`
	StreakSince   int64  `dynamodbav:"streakSince"`
	LastCheckedAt int64  `dynamodbav:"lastCheckedAt"`
	LastLatencyMs int64  `dynamodbav:"lastLatencyMs"`
	LastReason    string `dynamodbav:"lastReason,omitempty"`
}

type incidentItem struct {
	PK         string `dynamodbav:"PK"`
	SK         string `dynamodbav:"SK"`
	EndpointID string `dynamodbav:"endpointId"`
	StartedAt  int64  `dynamodbav:"startedAt"`
	EndedAt    *int64 `dynamodbav:"endedAt,omitempty"`
	Reason     string `dynamodbav:"reason"`
}

func newCheckItem(r monitor.CheckResult) checkItem {
	return checkItem{
		PK:         endpointPK(r.EndpointID),
		SK:         checkSK(r.At),
		OK:         r.OK,
		LatencyMs:  r.Latency.Milliseconds(),
		StatusCode: r.StatusCode,
		Error:      r.Reason,
		TTL:        r.At.Add(checkTTL).Unix(),
	}
}

func (it checkItem) result(endpointID string) monitor.CheckResult {
	return monitor.CheckResult{
		EndpointID: endpointID,
		At:         unixSK(it.SK, checkPrefix),
		OK:         it.OK,
		Latency:    time.Duration(it.LatencyMs) * time.Millisecond,
		StatusCode: it.StatusCode,
		Reason:     it.Error,
	}
}

func (it rollupItem) rollup() monitor.Rollup {
	return monitor.Rollup{Total: it.Total, Up: it.UpCount, LatencySumMs: it.LatencySumMs}
}

func newStateItem(s monitor.State) stateItem {
	return stateItem{
		PK:            statePK,
		SK:            s.EndpointID,
		Status:        string(s.Status),
		Since:         s.Since.Unix(),
		LastOK:        s.LastOK,
		Streak:        s.Streak,
		StreakSince:   s.StreakSince.Unix(),
		LastCheckedAt: s.LastCheckedAt.Unix(),
		LastLatencyMs: s.LastLatency.Milliseconds(),
		LastReason:    s.LastReason,
	}
}

func (it stateItem) state() monitor.State {
	return monitor.State{
		EndpointID:    it.SK,
		Status:        monitor.Status(it.Status),
		Since:         utc(it.Since),
		LastOK:        it.LastOK,
		Streak:        it.Streak,
		StreakSince:   utc(it.StreakSince),
		LastCheckedAt: utc(it.LastCheckedAt),
		LastLatency:   time.Duration(it.LastLatencyMs) * time.Millisecond,
		LastReason:    it.LastReason,
	}
}

// incidentItems returns the global and the per-endpoint copy of an incident.
func incidentItems(inc monitor.Incident) (global, perEndpoint incidentItem) {
	base := incidentItem{EndpointID: inc.EndpointID, StartedAt: inc.StartedAt.Unix(), Reason: inc.Reason}
	if inc.EndedAt != nil {
		end := inc.EndedAt.Unix()
		base.EndedAt = &end
	}
	global, perEndpoint = base, base
	global.PK, global.SK = incidentPK, incidentSK(inc.StartedAt, inc.EndpointID)
	perEndpoint.PK, perEndpoint.SK = endpointPK(inc.EndpointID), epIncidentSK(inc.StartedAt)
	return global, perEndpoint
}

func (it incidentItem) incident() monitor.Incident {
	inc := monitor.Incident{EndpointID: it.EndpointID, StartedAt: utc(it.StartedAt), Reason: it.Reason}
	if it.EndedAt != nil {
		end := utc(*it.EndedAt)
		inc.EndedAt = &end
	}
	return inc
}

func utc(sec int64) time.Time { return time.Unix(sec, 0).UTC() }

// unixSK parses "<prefix><10-digit unix>". Malformed keys give the zero time.
func unixSK(sk, prefix string) time.Time {
	var sec int64
	for _, c := range sk[min(len(prefix), len(sk)):] {
		if c < '0' || c > '9' {
			return time.Time{}
		}
		sec = sec*10 + int64(c-'0')
	}
	return utc(sec)
}
