// Command checker probes the configured endpoints, stores the results and publishes
// status.json.
//
// The configuration is read at the start of every run: from the SSM parameter named by
// UPCHECK_CONFIG_PARAMETER (Lambda), or from UPCHECK_CONFIG_FILE (default config.yaml)
// locally. Edits apply on the next run without a rebuild or a restart.
//
// In AWS Lambda (EventBridge Scheduler, every minute) each invocation is one run:
// status.json goes to S3 and notifier secrets come from SSM Parameter Store. Locally it runs
// in a loop, writes status.json to a file for Vite, logs alerts instead of sending them
// unless --notify=config, and refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a
// local DynamoDB (override with --allow-remote-aws).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/ssm"

	"github.com/oliverilp/upcheck/app/internal/awsenv"
	"github.com/oliverilp/upcheck/app/internal/checker"
	"github.com/oliverilp/upcheck/app/internal/configsource"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/notify"
	"github.com/oliverilp/upcheck/app/internal/probe"
	"github.com/oliverilp/upcheck/app/internal/publish"
	"github.com/oliverilp/upcheck/app/internal/secrets"
	"github.com/oliverilp/upcheck/app/internal/store/dynamo"
)

// localRunTimeout bounds one local run. Probes take at most 15 s; the rest is writes and
// alerts. In Lambda a run ends lambdaMargin before the function's own timeout instead, so a
// run that overruns still logs why.
const (
	localRunTimeout = 50 * time.Second
	lambdaMargin    = 2 * time.Second
)

func main() {
	log := awsenv.NewLogger()
	var err error
	if awsenv.IsLambda() {
		err = runLambda(log)
	} else {
		err = runLocal(log)
	}
	if err != nil {
		log.Error("checker failed", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func runLambda(log *slog.Logger) error {
	ctx := context.Background()
	if os.Getenv(awsenv.EnvConfigParam) == "" && os.Getenv(awsenv.EnvConfigFile) == "" {
		return fmt.Errorf("%s is not set", awsenv.EnvConfigParam)
	}
	bucket := os.Getenv(awsenv.EnvBucket)
	if bucket == "" {
		return fmt.Errorf("%s is not set", awsenv.EnvBucket)
	}
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}

	ssmClient := ssm.NewFromConfig(awsCfg)
	prefix := awsenv.Getenv(awsenv.EnvSSMPrefix, "/upcheck/")
	r := &runner{
		configs: &configsource.Reloader{Source: awsenv.ConfigSource(awsCfg)},
		checker: &checker.Checker{
			Store:     dynamo.New(dynamodb.NewFromConfig(awsCfg), awsenv.TableName()),
			Prober:    probe.NewHTTP(),
			Publisher: publish.S3{Client: s3.NewFromConfig(awsCfg), Bucket: bucket, Key: awsenv.Getenv(awsenv.EnvStatusKey, "status.json")},
			Now:       time.Now,
			Log:       log,
		},
		// Secrets are read when the enabled notifiers change (so once per cold start), and
		// again on every run while that fails, so a broken alert setup can't go unnoticed.
		notifierFor: func(ctx context.Context, names []string) (notify.Notifier, error) {
			sec, err := secrets.LoadSSM(ctx, ssmClient, prefix, secrets.KeysFor(names)...)
			if err != nil {
				return nil, err
			}
			return notify.FromConfig(names, sec, notify.NewHTTPClient())
		},
		log: log,
	}
	lambda.Start(func(ctx context.Context) error {
		ctx, cancel := withLambdaDeadline(ctx)
		defer cancel()
		_, err := r.run(ctx)
		if err != nil {
			log.ErrorContext(ctx, "run failed", slog.String("error", err.Error()))
		}
		return err
	})
	return nil
}

// withLambdaDeadline ends the run lambdaMargin before the invocation's deadline.
func withLambdaDeadline(ctx context.Context) (context.Context, context.CancelFunc) {
	if deadline, ok := ctx.Deadline(); ok {
		return context.WithDeadline(ctx, deadline.Add(-lambdaMargin))
	}
	return context.WithTimeout(ctx, localRunTimeout)
}

func runLocal(log *slog.Logger) error {
	once := flag.Bool("once", false, "run once and exit")
	interval := flag.Duration("interval", time.Minute, "time between runs (at least 5s)")
	notifyMode := flag.String("notify", "log", `"log" logs alerts; "config" also sends them through alerting.notifiers, with secrets from the environment`)
	allowRemote := flag.Bool("allow-remote-aws", false, "allow a DynamoDB endpoint that isn't local (real AWS)")
	flag.Parse()

	if *interval < 5*time.Second {
		return errors.New("--interval must be at least 5s")
	}
	if err := awsenv.RequireLocalDynamoDB(*allowRemote); err != nil {
		return err
	}

	logNotifier := notify.Log{Logger: log}
	var notifierFor func(context.Context, []string) (notify.Notifier, error)
	switch *notifyMode {
	case "log":
		notifierFor = func(context.Context, []string) (notify.Notifier, error) { return logNotifier, nil }
	case "config":
		notifierFor = func(_ context.Context, names []string) (notify.Notifier, error) {
			configured, err := notify.FromConfig(names, secrets.Env{}, notify.NewHTTPClient())
			if err != nil {
				return nil, err
			}
			return append(notify.Multi{logNotifier}, configured...), nil
		}
	default:
		return fmt.Errorf(`--notify must be "log" or "config", not %q`, *notifyMode)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}
	configs := &configsource.Reloader{Source: awsenv.ConfigSource(awsCfg)}
	cfg, ok, err := configs.Load(ctx)
	if !ok {
		return err // fail fast on a missing or invalid config at startup
	}

	statusFile := awsenv.Getenv(awsenv.EnvStatusFile, "../web/public/status.json")
	r := &runner{
		configs: configs,
		checker: &checker.Checker{
			Store:     dynamo.New(dynamodb.NewFromConfig(awsCfg), awsenv.TableName()),
			Prober:    probe.NewHTTP(),
			Publisher: publish.File{Path: statusFile},
			Now:       time.Now,
			Log:       log,
		},
		notifierFor: notifierFor,
		log:         log,
	}

	runOnce := func() error {
		// A run in progress finishes even after Ctrl+C; a second Ctrl+C kills the process.
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), localRunTimeout)
		defer cancel()
		begin := time.Now()
		report, err := r.run(rctx)
		down := 0
		for _, e := range report.Snapshot.Endpoints {
			if e.Status == monitor.StatusDown.Contract() {
				down++
			}
		}
		log.Info("run",
			slog.Int("endpoints", len(report.Snapshot.Endpoints)),
			slog.Int("down", down),
			slog.Int("transitions", len(report.Transitions)),
			slog.Int64("durationMs", time.Since(begin).Milliseconds()),
			slog.String("statusFile", statusFile),
		)
		if err != nil {
			log.Error("run failed", slog.String("error", err.Error()))
		}
		return err
	}

	if *once {
		return runOnce()
	}
	log.Info("checker started", slog.Duration("interval", *interval), slog.Int("endpoints", len(cfg.Endpoints)))
	ticker := time.NewTicker(*interval)
	defer ticker.Stop()
	for {
		_ = runOnce() // logged; keep going
		select {
		case <-ctx.Done():
			stop()
			log.Info("checker stopped")
			return nil
		case <-ticker.C:
		}
	}
}
