// Package checker runs one round of checks: probe every endpoint, apply flap protection,
// store the results, publish status.json and send alerts.
package checker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/contract"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/notify"
	"github.com/oliverilp/upcheck/app/internal/probe"
	"github.com/oliverilp/upcheck/app/internal/publish"
	"github.com/oliverilp/upcheck/app/internal/store"
)

// writeConcurrency bounds parallel DynamoDB writes, to stay friendly with 5 WCU/s.
const writeConcurrency = 4

// Checker holds everything a run needs.
type Checker struct {
	Config    config.Config
	Store     store.CheckerStore
	Prober    probe.Prober
	Publisher publish.Publisher
	Notifier  notify.Notifier
	Now       func() time.Time
	Log       *slog.Logger
}

// Report says what a run did.
type Report struct {
	At       time.Time
	Snapshot contract.StatusSnapshot
	// Transitions are the status changes that were saved (and alerted).
	Transitions []monitor.Transition
	// Retired are the ids of states deleted because their endpoint left the config.
	Retired []string
}

type endpointRun struct {
	ep       config.Endpoint
	result   monitor.CheckResult
	prevHour []store.TimedRollup
	hour     monitor.Rollup
	recorded bool
	state    monitor.State
	tr       *monitor.Transition
	saved    bool
	err      error
}

// Run performs one round. Problems with one endpoint don't stop the others: Run carries
// on and returns every error joined. Only failing to read the saved states aborts the
// run, before anything is written.
func (c *Checker) Run(ctx context.Context) (Report, error) {
	at := contract.Time(c.Now())
	hour := monitor.HourStart(at)
	runs := make([]*endpointRun, len(c.Config.Endpoints))
	for i, ep := range c.Config.Endpoints {
		runs[i] = &endpointRun{ep: ep}
	}

	// 1. Probe while reading the states and the previous 23 hours.
	var states map[string]monitor.State
	var statesErr error
	var wg sync.WaitGroup
	wg.Go(func() { states, statesErr = c.Store.States(ctx) })
	for _, r := range runs {
		wg.Go(func() { r.result = c.Prober.Probe(ctx, r.ep, at) })
		wg.Go(func() {
			r.prevHour, r.err = c.Store.HourlyRollups(ctx, r.ep.ID, hour.Add(-23*time.Hour), hour.Add(-time.Hour))
			if r.err != nil {
				r.err = fmt.Errorf("%s: read previous hours: %w", r.ep.ID, r.err)
			}
		})
	}
	wg.Wait()
	if statesErr != nil {
		return Report{At: at}, fmt.Errorf("read states: %w", statesErr)
	}

	// 2. Flap protection.
	th := monitor.Thresholds{Failure: c.Config.Alerting.FailureThreshold, Recovery: c.Config.Alerting.RecoveryThreshold}
	for _, r := range runs {
		prev, ok := states[r.ep.ID]
		if !ok {
			prev = monitor.NewState(r.ep.ID, at)
		}
		r.state, r.tr = monitor.Evaluate(prev, r.result, th)
	}

	// 3. Write: the check, then the state (with the incident when the status changed).
	g := errgroup.Group{}
	g.SetLimit(writeConcurrency)
	for _, r := range runs {
		g.Go(func() error {
			var errs []error
			h, err := c.Store.RecordCheck(ctx, r.result)
			if err != nil {
				errs = append(errs, fmt.Errorf("%s: record check: %w", r.ep.ID, err))
			} else {
				r.hour, r.recorded = h, true
			}
			if r.tr != nil {
				err = c.Store.SaveTransition(ctx, r.state, *r.tr)
				r.saved = err == nil
			} else {
				err = c.Store.SaveState(ctx, r.state)
			}
			if err != nil {
				errs = append(errs, fmt.Errorf("%s: save state: %w", r.ep.ID, err))
			}
			r.err = errors.Join(append([]error{r.err}, errs...)...)
			return nil
		})
	}

	// 4. Retire endpoints that left the config.
	var retired []string
	var retireErrs []error
	var mu sync.Mutex
	for id, st := range states {
		if _, ok := c.Config.Endpoint(id); ok {
			continue
		}
		g.Go(func() error {
			err := c.Store.Retire(ctx, st, at)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				retireErrs = append(retireErrs, fmt.Errorf("%s: retire: %w", id, err))
			} else {
				retired = append(retired, id)
			}
			return nil
		})
	}
	_ = g.Wait()

	// 5. status.json.
	report := Report{At: at, Retired: retired}
	errs := retireErrs
	endpointStates := make(map[string]monitor.State, len(runs))
	uptime := make(map[string]float64, len(runs))
	for _, r := range runs {
		endpointStates[r.ep.ID] = r.state
		current := r.hour
		if !r.recorded {
			current = monitor.RollupOf(r.result) // best effort when the write failed
		}
		roll := current
		for _, h := range r.prevHour {
			roll = roll.Add(h.Rollup)
		}
		if u, ok := roll.Uptime(); ok {
			uptime[r.ep.ID] = monitor.Round4(u)
		}
		errs = append(errs, r.err)
	}
	report.Snapshot = BuildSnapshot(c.Config, endpointStates, uptime, contract.Time(c.Now()))
	body, err := json.Marshal(report.Snapshot)
	if err != nil {
		errs = append(errs, fmt.Errorf("encode status.json: %w", err))
	} else if err := c.Publisher.Publish(ctx, body); err != nil {
		errs = append(errs, fmt.Errorf("publish status.json: %w", err))
	}

	// 6. Alerts, for the status changes that were saved.
	var alerts errgroup.Group
	alertErrs := make([]error, len(runs))
	for i, r := range runs {
		if r.tr == nil || !r.saved {
			continue
		}
		tr := *r.tr
		report.Transitions = append(report.Transitions, tr)
		c.Log.InfoContext(ctx, "state_change",
			slog.String("endpointId", tr.EndpointID),
			slog.String("from", string(tr.From)),
			slog.String("to", string(tr.To)),
			slog.Time("at", tr.At),
			slog.String("reason", tr.Reason),
		)
		alerts.Go(func() error {
			if err := c.Notifier.Notify(ctx, notify.Alert{Endpoint: r.ep, Transition: tr, PageURL: c.pageURL(r.ep.ID)}); err != nil {
				alertErrs[i] = fmt.Errorf("%s: alert: %w", r.ep.ID, err)
			}
			return nil
		})
	}
	_ = alerts.Wait()
	errs = append(errs, alertErrs...)
	return report, errors.Join(errs...)
}

func (c *Checker) pageURL(id string) string {
	if c.Config.Site.URL == "" {
		return ""
	}
	return c.Config.Site.URL + "/endpoints/" + id
}

// SiteOf is the branding published in status.json.
func SiteOf(s config.Site) contract.Site {
	site := contract.Site{Title: s.Title, Description: s.Description}
	if s.LogoURL != "" {
		logo := s.LogoURL
		site.LogoURL = &logo
	}
	return site
}

// BuildSnapshot makes status.json from the endpoints' states, in config order. An endpoint
// without a state is unknown; one without checks in the last 24 hours has uptime 0.
func BuildSnapshot(cfg config.Config, states map[string]monitor.State, uptime24h map[string]float64, generatedAt time.Time) contract.StatusSnapshot {
	snap := contract.StatusSnapshot{
		GeneratedAt: contract.Time(generatedAt),
		Site:        SiteOf(cfg.Site),
		Endpoints:   make([]contract.EndpointSummary, 0, len(cfg.Endpoints)),
	}
	down := 0
	for _, ep := range cfg.Endpoints {
		st, ok := states[ep.ID]
		if !ok {
			st = monitor.NewState(ep.ID, generatedAt)
		}
		sum := contract.EndpointSummary{
			ID:            ep.ID,
			Name:          ep.Name,
			Group:         ep.Group,
			Status:        st.Status.Contract(),
			Since:         contract.Time(st.Since),
			LastCheckedAt: contract.Time(st.LastCheckedAt),
			Uptime24h:     uptime24h[ep.ID],
		}
		if st.Status != monitor.StatusUnknown {
			sum.LatencyMs = int(st.LastLatency.Milliseconds())
		}
		if st.LastCheckedAt.IsZero() {
			sum.LastCheckedAt = sum.Since
		}
		if st.Status == monitor.StatusDown {
			down++
		}
		snap.Endpoints = append(snap.Endpoints, sum)
	}
	switch {
	case down == 0:
		snap.Overall = contract.OverallStatusOperational
	case down == len(snap.Endpoints):
		snap.Overall = contract.OverallStatusOutage
	default:
		snap.Overall = contract.OverallStatusDegraded
	}
	return snap
}
