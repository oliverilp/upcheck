package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"github.com/oliverilp/upcheck/app/internal/checker"
	"github.com/oliverilp/upcheck/app/internal/configsource"
	"github.com/oliverilp/upcheck/app/internal/notify"
)

// runner does one checker run with a freshly loaded configuration. Not safe for concurrent
// use: Lambda sends one event at a time and the local loop is sequential.
type runner struct {
	configs *configsource.Reloader
	checker *checker.Checker
	// notifierFor builds the notifier for the enabled notifiers (alerting.notifiers).
	notifierFor func(ctx context.Context, names []string) (notify.Notifier, error)
	log         *slog.Logger

	built     bool     // a notifier was built at least once
	names     []string // the notifiers it was built for
	notifyErr error    // why building it failed, if it did
}

// run loads the configuration and does one round. The notifier is rebuilt when the enabled
// notifiers change and after a failed build. A failed reload or notifier setup doesn't stop
// the checks, but the run still returns the error.
func (r *runner) run(ctx context.Context) (checker.Report, error) {
	cfg, ok, cfgErr := r.configs.Load(ctx)
	if !ok {
		return checker.Report{}, cfgErr
	}
	if cfgErr != nil {
		r.log.ErrorContext(ctx, "config reload failed", slog.String("error", cfgErr.Error()))
	}

	if !r.built || r.notifyErr != nil || !slices.Equal(r.names, cfg.Alerting.Notifiers) {
		n, err := r.notifierFor(ctx, cfg.Alerting.Notifiers)
		if err != nil {
			err = fmt.Errorf("notifier setup: %w", err)
			r.log.ErrorContext(ctx, "notifier setup failed", slog.String("error", err.Error()))
			n = notify.Multi{}
		}
		r.checker.Notifier = n
		r.names, r.notifyErr, r.built = slices.Clone(cfg.Alerting.Notifiers), err, true
	}

	r.checker.Config = cfg
	report, err := r.checker.Run(ctx)
	return report, errors.Join(cfgErr, r.notifyErr, err)
}
