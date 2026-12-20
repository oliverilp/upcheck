// Package api is the read-only HTTP API behind /api/*: history, daily uptime and
// incidents. It runs as a plain net/http server locally and behind a Lambda function URL
// in AWS, unchanged.
package api

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"runtime/debug"
	"slices"
	"strconv"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/series"
	"github.com/oliverilp/upcheck/app/internal/store"
)

// Cache-Control of successful responses. CloudFront honours s-maxage; browsers don't
// cache. Errors are never cached.
const (
	CacheHistory   = "public, s-maxage=60"
	CacheDaily     = "public, s-maxage=3600"
	CacheIncidents = "public, s-maxage=60"
	CacheError     = "no-store"
)

// Error codes in ApiErrorBody.
const (
	CodeInvalidParameter = "invalid_parameter"
	CodeEndpointNotFound = "endpoint_not_found"
	CodeNotFound         = "not_found"
	CodeMethodNotAllowed = "method_not_allowed"
	CodeInternal         = "internal_error"
)

// Parameter limits.
const (
	DefaultDays  = 90
	MaxDays      = 90
	DefaultLimit = 20
	MaxLimit     = 100
)

// EndpointCacheTTL is how long the list of known endpoint ids is reused. The checker adds and
// retires endpoints once a minute; CloudFront caches responses for at least as long.
const EndpointCacheTTL = 30 * time.Second

type server struct {
	store store.Reader
	now   func() time.Time
	log   *slog.Logger

	mu        sync.Mutex
	ids       []string
	idsLoaded time.Time
}

// New returns the API handler. It needs no configuration: the known endpoints are the ones
// the checker keeps a state for (store.Reader.EndpointIDs).
func New(st store.Reader, now func() time.Time, log *slog.Logger) http.Handler {
	s := &server{store: st, now: now, log: log}
	mux := http.NewServeMux()
	for path, h := range map[string]http.HandlerFunc{
		"/api/history":   s.history,
		"/api/daily":     s.daily,
		"/api/incidents": s.incidents,
	} {
		mux.HandleFunc("GET "+path, h) // GET patterns match HEAD too
		mux.HandleFunc(path, methodNotAllowed)
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, http.StatusNotFound, CodeNotFound, "no such API route")
	})
	return s.recoverer(mux)
}

func (s *server) history(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	ep, rng := q.Get("ep"), q.Get("range")
	if ep == "" {
		writeError(w, r, http.StatusBadRequest, CodeInvalidParameter, "ep is required")
		return
	}
	spec, ok := series.SpecFor(contract.HistoryRange(rng))
	if !ok {
		writeError(w, r, http.StatusBadRequest, CodeInvalidParameter, "range must be one of 24h, 7d, 30d, 1y")
		return
	}
	if !s.known(w, r, ep) {
		return
	}

	now := contract.Time(s.now())
	from := spec.From(now)
	var buckets []series.Bucket
	switch spec.Resolution {
	case contract.HistoryResolutionRaw:
		checks, err := s.store.Checks(r.Context(), ep, from, now)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		buckets = series.FromChecks(checks)
	case contract.HistoryResolutionHour:
		hours, err := s.store.HourlyRollups(r.Context(), ep, from, now)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		buckets = make([]series.Bucket, len(hours))
		for i, h := range hours {
			buckets[i] = series.Bucket{Start: h.Start, Rollup: h.Rollup}
		}
	case contract.HistoryResolutionDay:
		days, err := s.store.DailyRollups(r.Context(), ep, monitor.DayOf(from), monitor.DayOf(now))
		if err != nil {
			s.internal(w, r, err)
			return
		}
		buckets = make([]series.Bucket, 0, len(days))
		for _, d := range days {
			start, err := time.Parse(time.DateOnly, d.Date)
			if err != nil {
				continue
			}
			buckets = append(buckets, series.Bucket{Start: start, Rollup: d.Rollup})
		}
	}

	writeJSON(w, r, CacheHistory, contract.HistoryResponse{
		EndpointID: ep,
		Range:      spec.Range,
		Resolution: spec.Resolution,
		Points:     series.Downsample(buckets, from, spec.Step),
	})
}

func (s *server) daily(w http.ResponseWriter, r *http.Request) {
	days, ok := intParam(r, "days", DefaultDays, MaxDays)
	if !ok {
		writeError(w, r, http.StatusBadRequest, CodeInvalidParameter, fmt.Sprintf("days must be between 1 and %d", MaxDays))
		return
	}
	today := contract.Time(s.now()).Truncate(24 * time.Hour)
	first := today.AddDate(0, 0, -(days - 1))

	ids, err := s.endpointIDs(r)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	out := contract.DailyResponse{Endpoints: make([]contract.DailyEndpoint, len(ids))}
	g, ctx := errgroup.WithContext(r.Context())
	g.SetLimit(8)
	for i, id := range ids {
		g.Go(func() error {
			rollups, err := s.store.DailyRollups(ctx, id, monitor.DayOf(first), monitor.DayOf(today))
			if err != nil {
				return fmt.Errorf("daily rollups of %s: %w", id, err)
			}
			out.Endpoints[i] = contract.DailyEndpoint{ID: id, Days: fillDays(first, days, rollups)}
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, r, CacheDaily, out)
}

// fillDays returns one entry per day from first, oldest first: null for a day without checks.
func fillDays(first time.Time, days int, rollups []store.DatedRollup) []contract.DailyUptime {
	byDate := make(map[string]monitor.Rollup, len(rollups))
	for _, r := range rollups {
		byDate[r.Date] = r.Rollup
	}
	out := make([]contract.DailyUptime, days)
	for i := range out {
		date := monitor.DayOf(first.AddDate(0, 0, i))
		out[i].Date = date
		if u, ok := byDate[date].Uptime(); ok {
			u = monitor.Round4(u)
			out[i].Uptime = &u
		}
	}
	return out
}

func (s *server) incidents(w http.ResponseWriter, r *http.Request) {
	limit, ok := intParam(r, "limit", DefaultLimit, MaxLimit)
	if !ok {
		writeError(w, r, http.StatusBadRequest, CodeInvalidParameter, fmt.Sprintf("limit must be between 1 and %d", MaxLimit))
		return
	}
	ep := ""
	if r.URL.Query().Has("ep") {
		ep = r.URL.Query().Get("ep")
		if !s.known(w, r, ep) {
			return
		}
	}
	incs, err := s.store.Incidents(r.Context(), ep, limit)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	out := contract.IncidentsResponse{Incidents: make([]contract.Incident, len(incs))}
	for i, inc := range incs {
		c := contract.Incident{EndpointID: inc.EndpointID, StartedAt: contract.Time(inc.StartedAt), Reason: inc.Reason}
		if inc.EndedAt != nil {
			end := contract.Time(*inc.EndedAt)
			sec := int64(end.Sub(c.StartedAt).Seconds())
			c.EndedAt, c.DurationSec = &end, &sec
		}
		out.Incidents[i] = c
	}
	writeJSON(w, r, CacheIncidents, out)
}

var idPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

// endpointIDs returns the monitored endpoint ids, sorted, from a cache refreshed every
// EndpointCacheTTL. A failed refresh isn't cached.
func (s *server) endpointIDs(r *http.Request) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ids != nil && s.now().Sub(s.idsLoaded) < EndpointCacheTTL {
		return s.ids, nil
	}
	ids, err := s.store.EndpointIDs(r.Context())
	if err != nil {
		return nil, fmt.Errorf("list endpoints: %w", err)
	}
	s.ids, s.idsLoaded = ids, s.now()
	return ids, nil
}

// known writes an error and returns false when ep isn't a monitored endpoint (404) or the
// list can't be read (500).
func (s *server) known(w http.ResponseWriter, r *http.Request, ep string) bool {
	ids, err := s.endpointIDs(r)
	if err != nil {
		s.internal(w, r, err)
		return false
	}
	if _, found := slices.BinarySearch(ids, ep); found {
		return true
	}
	msg := "unknown endpoint"
	if idPattern.MatchString(ep) {
		msg = fmt.Sprintf("unknown endpoint %q", ep) // echo only what is a valid id
	}
	writeError(w, r, http.StatusNotFound, CodeEndpointNotFound, msg)
	return false
}

// intParam parses an optional decimal parameter in [1, upper]. Only digits are accepted.
func intParam(r *http.Request, name string, fallback, upper int) (int, bool) {
	if !r.URL.Query().Has(name) {
		return fallback, true
	}
	raw := r.URL.Query().Get(name)
	if raw == "" || len(raw) > 4 {
		return 0, false
	}
	for _, c := range raw {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	n, err := strconv.Atoi(raw)
	return n, err == nil && n >= 1 && n <= upper
}

func methodNotAllowed(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Allow", "GET, HEAD")
	writeError(w, r, http.StatusMethodNotAllowed, CodeMethodNotAllowed, "only GET and HEAD are allowed")
}

func (s *server) internal(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() == nil {
		s.log.ErrorContext(r.Context(), "request failed", slog.String("path", r.URL.Path), slog.String("error", err.Error()))
	}
	writeError(w, r, http.StatusInternalServerError, CodeInternal, "internal error")
}

func (s *server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler { //nolint:errorlint // re-panicked as is, by convention
					panic(v)
				}
				s.log.ErrorContext(r.Context(), "panic", slog.String("path", r.URL.Path),
					slog.String("error", fmt.Sprint(v)), slog.String("stack", string(debug.Stack())))
				writeError(w, r, http.StatusInternalServerError, CodeInternal, "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func writeError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	var body contract.ApiErrorBody
	body.Error.Code, body.Error.Message = code, message
	write(w, r, status, CacheError, body)
}

func writeJSON(w http.ResponseWriter, r *http.Request, cacheControl string, v any) {
	write(w, r, http.StatusOK, cacheControl, v)
}

func write(w http.ResponseWriter, r *http.Request, status int, cacheControl string, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		status, cacheControl = http.StatusInternalServerError, CacheError
		body = []byte(`{"error":{"code":"internal_error","message":"internal error"}}`)
	}
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", cacheControl)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}
