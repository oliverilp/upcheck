// Package configsource loads config.yaml at runtime: from a local file in development, or
// from an SSM Parameter Store parameter in Lambda. Nothing is embedded at build time, so one
// release binary serves every deployment.
package configsource

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"

	"github.com/oliverilp/upcheck/app/internal/config"
)

// Source loads and validates the configuration.
type Source interface {
	Load(ctx context.Context) (config.Config, error)
}

// File reads a local YAML file.
type File struct {
	Path string
}

// Load implements Source.
func (f File) Load(context.Context) (config.Config, error) {
	b, err := os.ReadFile(f.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return config.Config{}, fmt.Errorf("%s does not exist: copy config.example.yaml to it (or run `task setup`)", f.Path)
	}
	if err != nil {
		return config.Config{}, fmt.Errorf("read %s: %w", f.Path, err)
	}
	cfg, err := config.Parse(b)
	if err != nil {
		return config.Config{}, fmt.Errorf("%s: %w", f.Path, err)
	}
	return cfg, nil
}

// SSMAPI is the part of the SSM client SSM uses.
type SSMAPI interface {
	GetParameter(ctx context.Context, in *ssm.GetParameterInput, optFns ...func(*ssm.Options)) (*ssm.GetParameterOutput, error)
}

// SSM reads a parameter whose value is the YAML document. A String parameter is enough:
// the config holds no secrets. A SecureString also works (decrypted on read).
type SSM struct {
	Client SSMAPI
	Name   string
}

// Load implements Source.
func (s SSM) Load(ctx context.Context) (config.Config, error) {
	out, err := s.Client.GetParameter(ctx, &ssm.GetParameterInput{Name: aws.String(s.Name), WithDecryption: aws.Bool(true)})
	if err != nil {
		return config.Config{}, fmt.Errorf("read SSM parameter %s: %w", s.Name, err)
	}
	if out.Parameter == nil {
		return config.Config{}, fmt.Errorf("read SSM parameter %s: empty response", s.Name)
	}
	cfg, err := config.Parse([]byte(aws.ToString(out.Parameter.Value)))
	if err != nil {
		return config.Config{}, fmt.Errorf("SSM parameter %s: %w", s.Name, err)
	}
	return cfg, nil
}

// Reloader loads the configuration on every call and remembers the last good one, so a
// broken edit or a failed read doesn't stop the checks. Not safe for concurrent use.
type Reloader struct {
	Source Source
	last   *config.Config
}

// Load returns the freshly loaded configuration. When loading fails it returns the last
// good one together with the error; ok is false only when nothing has loaded yet.
func (r *Reloader) Load(ctx context.Context) (cfg config.Config, ok bool, err error) {
	cfg, err = r.Source.Load(ctx)
	if err == nil {
		r.last = &cfg
		return cfg, true, nil
	}
	if r.last != nil {
		return *r.last, true, fmt.Errorf("reload config (still using the last good one): %w", err)
	}
	return config.Config{}, false, err
}
