package main

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/checker"
	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/configsource"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/notify"
	"github.com/oliverilp/upcheck/app/internal/store/memstore"
)

type upProber struct{}

func (upProber) Probe(_ context.Context, ep config.Endpoint, at time.Time) monitor.CheckResult {
	return monitor.CheckResult{EndpointID: ep.ID, At: at, OK: true, Latency: 10 * time.Millisecond}
}

type discard struct{}

func (discard) Publish(context.Context, []byte) error { return nil }

// configs returns the queued configs (or errors) one per Load.
type configs []any

func (c *configs) Load(context.Context) (config.Config, error) {
	next := (*c)[0]
	*c = (*c)[1:]
	if err, ok := next.(error); ok {
		return config.Config{}, err
	}
	return next.(config.Config), nil
}

func cfgWith(notifiers []string, ids ...string) config.Config {
	cfg := config.Config{
		Site:     config.Site{Title: "upcheck"},
		Alerting: config.Alerting{FailureThreshold: 2, RecoveryThreshold: 1, Notifiers: notifiers},
	}
	for _, id := range ids {
		cfg.Endpoints = append(cfg.Endpoints, config.Endpoint{ID: id, Name: id, Group: "G", URL: "https://" + id + ".example.com"})
	}
	return cfg
}

func newRunner(src configsource.Source, build func(names []string) error) (*runner, *[][]string) {
	var builds [][]string
	t0 := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	return &runner{
		configs: &configsource.Reloader{Source: src},
		checker: &checker.Checker{
			Store: memstore.New(), Prober: upProber{}, Publisher: discard{},
			Now: func() time.Time { return t0 }, Log: slog.New(slog.DiscardHandler),
		},
		notifierFor: func(_ context.Context, names []string) (notify.Notifier, error) {
			builds = append(builds, names)
			if err := build(names); err != nil {
				return nil, err
			}
			return notify.Multi{}, nil
		},
		log: slog.New(slog.DiscardHandler),
	}, &builds
}

func TestRunnerReloadsTheConfigEveryRun(t *testing.T) {
	boom := errors.New("parameter not found")
	src := &configs{boom, cfgWith(nil, "a"), cfgWith(nil, "a", "b"), boom}
	r, _ := newRunner(src, func([]string) error { return nil })
	ctx := context.Background()

	if _, err := r.run(ctx); !errors.Is(err, boom) {
		t.Fatalf("run without any config: err = %v", err)
	}
	if rep, err := r.run(ctx); err != nil || len(rep.Snapshot.Endpoints) != 1 {
		t.Fatalf("first config: %d endpoints, %v", len(rep.Snapshot.Endpoints), err)
	}
	if rep, err := r.run(ctx); err != nil || len(rep.Snapshot.Endpoints) != 2 {
		t.Fatalf("edited config: %d endpoints, %v", len(rep.Snapshot.Endpoints), err)
	}
	rep, err := r.run(ctx)
	if !errors.Is(err, boom) || len(rep.Snapshot.Endpoints) != 2 {
		t.Fatalf("failed reload: %d endpoints, %v (want the last good config and the error)", len(rep.Snapshot.Endpoints), err)
	}
}

func TestRunnerRebuildsTheNotifierOnlyWhenNeeded(t *testing.T) {
	src := &configs{
		cfgWith([]string{"telegram"}, "a"),
		cfgWith([]string{"telegram"}, "a"),
		cfgWith([]string{"telegram", "discord"}, "a"),
		cfgWith([]string{"telegram", "discord"}, "a"),
		cfgWith([]string{"telegram", "discord"}, "a"),
	}
	failures := 1 // the build for [telegram discord] fails once
	r, builds := newRunner(src, func(names []string) error {
		if len(names) == 2 && failures > 0 {
			failures--
			return errors.New("secret is not set")
		}
		return nil
	})
	ctx := context.Background()

	for i, wantErr := range []bool{false, false, true, false, false} {
		_, err := r.run(ctx)
		if gotErr := err != nil; gotErr != wantErr {
			t.Fatalf("run %d: err = %v, want error %v", i, err, wantErr)
		}
		if err != nil && !strings.Contains(err.Error(), "notifier setup") {
			t.Fatalf("run %d: err = %v", i, err)
		}
	}
	// Built for [telegram], kept, rebuilt for the new list (failed), retried, then kept.
	if len(*builds) != 3 {
		t.Errorf("builds = %v, want 3", *builds)
	}
}
