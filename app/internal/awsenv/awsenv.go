// Package awsenv holds the wiring shared by the binaries: Lambda detection, AWS config,
// the JSON logger and the local-mode safety guard.
package awsenv

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/ssm"

	"github.com/oliverilp/upcheck/app/internal/configsource"
)

// Environment variables read by the binaries.
const (
	EnvTable         = "UPCHECK_TABLE"
	EnvBucket        = "UPCHECK_BUCKET"
	EnvStatusKey     = "UPCHECK_STATUS_KEY"
	EnvStatusFile    = "UPCHECK_STATUS_FILE"
	EnvSSMPrefix     = "UPCHECK_SSM_PREFIX"
	EnvConfigParam   = "UPCHECK_CONFIG_PARAMETER"
	EnvConfigFile    = "UPCHECK_CONFIG_FILE"
	EnvDynamoDBURL   = "AWS_ENDPOINT_URL_DYNAMODB"
	envLambdaRuntime = "AWS_LAMBDA_RUNTIME_API"
)

// IsLambda reports whether the process runs inside AWS Lambda.
func IsLambda() bool { return os.Getenv(envLambdaRuntime) != "" }

// Getenv returns the variable or a default.
func Getenv(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// TableName is the DynamoDB table (UPCHECK_TABLE, default "upcheck").
func TableName() string { return Getenv(EnvTable, "upcheck") }

// NewLogger returns the JSON logger every binary uses. Services log only errors and state
// changes, so Info is the lowest level that matters.
func NewLogger() *slog.Logger {
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
}

// DefaultConfigFile is the local config file, relative to app/ where `task` runs.
const DefaultConfigFile = "config.yaml"

// ConfigSource says where config.yaml comes from: the SSM parameter named by
// UPCHECK_CONFIG_PARAMETER when it is set (always in Lambda), otherwise the file named by
// UPCHECK_CONFIG_FILE (default config.yaml).
func ConfigSource(awsCfg aws.Config) configsource.Source {
	if name := os.Getenv(EnvConfigParam); name != "" {
		return configsource.SSM{Client: ssm.NewFromConfig(awsCfg), Name: name}
	}
	return configsource.File{Path: Getenv(EnvConfigFile, DefaultConfigFile)}
}

// LoadAWS loads the default AWS configuration (environment, profile or Lambda role). The
// SDK reads AWS_ENDPOINT_URL_DYNAMODB itself. Up to 5 attempts ride out short throttling
// of the table's provisioned capacity.
func LoadAWS(ctx context.Context) (aws.Config, error) {
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRetryMaxAttempts(5))
	if err != nil {
		return aws.Config{}, fmt.Errorf("load AWS config: %w", err)
	}
	return cfg, nil
}

// ErrRemoteAWS is returned by RequireLocalDynamoDB.
var ErrRemoteAWS = errors.New("refusing to use real AWS from a local run")

// RequireLocalDynamoDB guards local runs: unless allowRemote is set, AWS_ENDPOINT_URL_DYNAMODB
// must point at a local DynamoDB, so a missing .env can't write to a real table through
// your AWS profile.
func RequireLocalDynamoDB(allowRemote bool) error {
	if allowRemote {
		return nil
	}
	raw := os.Getenv(EnvDynamoDBURL)
	if raw == "" {
		return fmt.Errorf("%w: %s is not set (copy .env.example to .env, run through `task`, or pass --allow-remote-aws)", ErrRemoteAWS, EnvDynamoDBURL)
	}
	if !IsLocalURL(raw) {
		return fmt.Errorf("%w: %s=%s is not a local address (pass --allow-remote-aws to mean it)", ErrRemoteAWS, EnvDynamoDBURL, raw)
	}
	return nil
}

// IsLocalURL reports whether the URL's host is this machine.
func IsLocalURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1", "host.docker.internal":
		return true
	}
	return false
}
