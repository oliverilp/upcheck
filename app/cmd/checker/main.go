// Command checker probes the configured endpoints, stores the results and publishes
// status.json.
//
// In AWS Lambda (EventBridge, every minute) each invocation is one run: status.json goes
// to S3 and notifier secrets come from SSM Parameter Store. Locally it runs in a loop,
// writes status.json to a file for Vite, logs alerts instead of sending them unless
// --notify=config, and refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a local
// DynamoDB (override with --allow-remote-aws).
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
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/notify"
	"github.com/oliverilp/upcheck/app/internal/probe"
	"github.com/oliverilp/upcheck/app/internal/publish"
	"github.com/oliverilp/upcheck/app/internal/secrets"
	"github.com/oliverilp/upcheck/app/internal/store/dynamo"
)

// runTimeout bounds one run. Probes take at most 15 s; the rest is writes and alerts.
const runTimeout = 50 * time.Second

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
	cfg, err := awsenv.LoadConfig()
	if err != nil {
		return err
	}
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}
	bucket := os.Getenv(awsenv.EnvBucket)
	if bucket == "" {
		return fmt.Errorf("%s is not set", awsenv.EnvBucket)
	}

	// Secrets are read once per cold start. If that fails the checks still run and every
	// invocation reports the error, so a broken alert setup can't go unnoticed.
	keys := secrets.KeysFor(cfg.Alerting.Notifiers)
	var notifier notify.Multi
	sec, setupErr := secrets.LoadSSM(ctx, ssm.NewFromConfig(awsCfg), awsenv.Getenv(awsenv.EnvSSMPrefix, "/upcheck/"), keys...)
	if setupErr == nil {
		notifier, setupErr = notify.FromConfig(cfg.Alerting.Notifiers, sec, notify.NewHTTPClient())
	}
	if setupErr != nil {
		setupErr = fmt.Errorf("notifier setup: %w", setupErr)
		log.Error("notifier setup failed", slog.String("error", setupErr.Error()))
	}

	c := &checker.Checker{
		Config:    cfg,
		Store:     dynamo.New(dynamodb.NewFromConfig(awsCfg), awsenv.TableName()),
		Prober:    probe.NewHTTP(),
		Publisher: publish.S3{Client: s3.NewFromConfig(awsCfg), Bucket: bucket, Key: awsenv.Getenv(awsenv.EnvStatusKey, "status.json")},
		Notifier:  notifier,
		Now:       time.Now,
		Log:       log,
	}
	lambda.Start(func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, runTimeout)
		defer cancel()
		_, err := c.Run(ctx)
		if err = errors.Join(setupErr, err); err != nil {
			log.ErrorContext(ctx, "run failed", slog.String("error", err.Error()))
		}
		return err
	})
	return nil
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
	cfg, err := awsenv.LoadConfig()
	if err != nil {
		return err
	}

	var notifier notify.Notifier = notify.Log{Logger: log}
	switch *notifyMode {
	case "log":
	case "config":
		configured, err := notify.FromConfig(cfg.Alerting.Notifiers, secrets.Env{}, notify.NewHTTPClient())
		if err != nil {
			return err
		}
		notifier = append(notify.Multi{notifier}, configured...)
	default:
		return fmt.Errorf(`--notify must be "log" or "config", not %q`, *notifyMode)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}
	statusFile := awsenv.Getenv(awsenv.EnvStatusFile, "../web/public/status.json")
	c := &checker.Checker{
		Config:    cfg,
		Store:     dynamo.New(dynamodb.NewFromConfig(awsCfg), awsenv.TableName()),
		Prober:    probe.NewHTTP(),
		Publisher: publish.File{Path: statusFile},
		Notifier:  notifier,
		Now:       time.Now,
		Log:       log,
	}

	runOnce := func() error {
		// A run in progress finishes even after Ctrl+C; a second Ctrl+C kills the process.
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), runTimeout)
		defer cancel()
		begin := time.Now()
		report, err := c.Run(rctx)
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
