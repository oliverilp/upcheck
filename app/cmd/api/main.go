// Command api serves the read-only API (/api/history, /api/daily, /api/incidents). It needs
// no configuration: the known endpoints are the ones the checker keeps a state for.
//
// In AWS Lambda it serves a function URL (InvokeMode RESPONSE_STREAM) through lambdaurl.
// Locally it listens on UPCHECK_API_ADDR (default :8080, where Vite proxies /api) and
// refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a local DynamoDB (override
// with --allow-remote-aws).
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aws/aws-lambda-go/lambdaurl"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"github.com/oliverilp/upcheck/app/internal/api"
	"github.com/oliverilp/upcheck/app/internal/awsenv"
	"github.com/oliverilp/upcheck/app/internal/store/dynamo"
)

func main() {
	log := awsenv.NewLogger()
	if err := run(log); err != nil {
		log.Error("api failed", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	allowRemote := flag.Bool("allow-remote-aws", false, "allow a DynamoDB endpoint that isn't local (real AWS)")
	flag.Parse()

	lambda := awsenv.IsLambda()
	if !lambda {
		if err := awsenv.RequireLocalDynamoDB(*allowRemote); err != nil {
			return err
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	awsCfg, err := awsenv.LoadAWS(ctx)
	if err != nil {
		return err
	}
	handler := api.New(dynamo.New(dynamodb.NewFromConfig(awsCfg), awsenv.TableName()), time.Now, log)

	if lambda {
		lambdaurl.Start(handler)
		return nil
	}

	addr := awsenv.Getenv("UPCHECK_API_ADDR", ":8080")
	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("api listening", slog.String("addr", addr))

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	log.Info("api stopped")
	return nil
}
