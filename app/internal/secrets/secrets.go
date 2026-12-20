// Package secrets provides the notifier credentials: from environment variables locally,
// and from SSM Parameter Store SecureStrings in Lambda, read once per cold start.
package secrets

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"

	"github.com/oliverilp/upcheck/app/internal/config"
)

// Key names one secret.
type Key string

// The secrets upcheck uses. These are parameter names, not values.
//
//nolint:gosec // G101 mistakes the names for credentials.
const (
	TelegramBotToken  Key = "telegram-bot-token"
	TelegramChatID    Key = "telegram-chat-id"
	DiscordWebhookURL Key = "discord-webhook-url"
)

// EnvName is the environment variable holding the key locally, e.g. TELEGRAM_BOT_TOKEN.
func (k Key) EnvName() string { return strings.ToUpper(strings.ReplaceAll(string(k), "-", "_")) }

// ErrMissing means a secret isn't set.
var ErrMissing = errors.New("secret is not set")

// Secrets returns secret values.
type Secrets interface {
	Get(ctx context.Context, k Key) (string, error)
}

// KeysFor lists the secrets the enabled notifiers need.
func KeysFor(notifiers []string) []Key {
	var keys []Key
	for _, n := range notifiers {
		switch n {
		case config.NotifierTelegram:
			keys = append(keys, TelegramBotToken, TelegramChatID)
		case config.NotifierDiscord:
			keys = append(keys, DiscordWebhookURL)
		}
	}
	return keys
}

// Env reads secrets from environment variables (a local .env).
type Env struct{}

// Get implements Secrets.
func (Env) Get(_ context.Context, k Key) (string, error) {
	if v := os.Getenv(k.EnvName()); v != "" {
		return v, nil
	}
	return "", fmt.Errorf("%w: %s", ErrMissing, k.EnvName())
}

// SSMAPI is the part of the SSM client this package uses.
type SSMAPI interface {
	GetParameters(ctx context.Context, in *ssm.GetParametersInput, optFns ...func(*ssm.Options)) (*ssm.GetParametersOutput, error)
}

// SSM holds parameters fetched once from Parameter Store.
type SSM struct {
	values map[Key]string
}

// LoadSSM fetches prefix+key for every key in one GetParameters call (at most 10 names),
// decrypting SecureStrings. Missing parameters are an error that names them.
func LoadSSM(ctx context.Context, client SSMAPI, prefix string, keys ...Key) (*SSM, error) {
	s := &SSM{values: map[Key]string{}}
	if len(keys) == 0 {
		return s, nil
	}
	names := make([]string, len(keys))
	byName := make(map[string]Key, len(keys))
	for i, k := range keys {
		names[i] = prefix + string(k)
		byName[names[i]] = k
	}
	out, err := client.GetParameters(ctx, &ssm.GetParametersInput{Names: names, WithDecryption: aws.Bool(true)})
	if err != nil {
		return nil, fmt.Errorf("read SSM parameters: %w", err)
	}
	if len(out.InvalidParameters) > 0 {
		return nil, fmt.Errorf("%w: SSM parameters %s", ErrMissing, strings.Join(out.InvalidParameters, ", "))
	}
	for _, p := range out.Parameters {
		if k, ok := byName[aws.ToString(p.Name)]; ok {
			s.values[k] = aws.ToString(p.Value)
		}
	}
	return s, nil
}

// Get implements Secrets.
func (s *SSM) Get(_ context.Context, k Key) (string, error) {
	if v := s.values[k]; v != "" {
		return v, nil
	}
	return "", fmt.Errorf("%w: %s", ErrMissing, k)
}
