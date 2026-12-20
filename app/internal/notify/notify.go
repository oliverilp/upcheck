// Package notify sends alerts when an endpoint goes down or comes back: to Telegram, to
// Discord, or to the log. Credentials never appear in errors: the Telegram token is part
// of the request URL and the Discord webhook URL is the credential, and Go's *url.Error
// includes the URL in its message.
package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/secrets"
)

// Timeout bounds each notifier's attempt to deliver one alert.
const Timeout = 5 * time.Second

// Alert is one status change of one endpoint.
type Alert struct {
	Endpoint   config.Endpoint
	Transition monitor.Transition
	// PageURL links to the endpoint on the status page; "" when site.url isn't set.
	PageURL string
}

// Text is the alert as plain text. It never includes the endpoint's URL.
func (a Alert) Text() string {
	tr := a.Transition
	var b strings.Builder
	if tr.Opens() {
		fmt.Fprintf(&b, "🔴 %s is down\n", a.Endpoint.Name)
		fmt.Fprintf(&b, "Reason: %s\n", tr.Reason)
		fmt.Fprintf(&b, "Since: %s", tr.At.UTC().Format("2006-01-02 15:04:05 UTC"))
	} else {
		fmt.Fprintf(&b, "🟢 %s is back up\n", a.Endpoint.Name)
		fmt.Fprintf(&b, "Down for %s (since %s)", HumanDuration(tr.Duration()), tr.IncidentStart.UTC().Format("2006-01-02 15:04 UTC"))
	}
	if a.PageURL != "" {
		b.WriteString("\n" + a.PageURL)
	}
	return b.String()
}

// HumanDuration formats d as "45s", "12m", "1h 5m" or "2d 3h".
func HumanDuration(d time.Duration) string {
	d = d.Round(time.Second)
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%ds", int(d.Seconds()))
	case d < time.Hour:
		return fmt.Sprintf("%dm", int(d.Minutes()))
	case d < 24*time.Hour:
		h, m := int(d.Hours()), int(d.Minutes())%60
		if m == 0 {
			return fmt.Sprintf("%dh", h)
		}
		return fmt.Sprintf("%dh %dm", h, m)
	default:
		days, h := int(d.Hours())/24, int(d.Hours())%24
		if h == 0 {
			return fmt.Sprintf("%dd", days)
		}
		return fmt.Sprintf("%dd %dh", days, h)
	}
}

// Notifier delivers alerts.
type Notifier interface {
	Notify(ctx context.Context, a Alert) error
}

// Log writes alerts to the log instead of sending them. It is the local default.
type Log struct {
	Logger *slog.Logger
}

// Notify implements Notifier.
func (l Log) Notify(ctx context.Context, a Alert) error {
	l.Logger.InfoContext(ctx, "alert",
		slog.String("endpointId", a.Endpoint.ID),
		slog.String("from", string(a.Transition.From)),
		slog.String("to", string(a.Transition.To)),
		slog.String("text", a.Text()),
	)
	return nil
}

// Multi sends every alert through several notifiers at once, each with its own Timeout.
// One failing doesn't stop the others; the errors are joined.
type Multi []Notifier

// Notify implements Notifier.
func (m Multi) Notify(ctx context.Context, a Alert) error {
	errs := make([]error, len(m))
	done := make(chan struct{})
	for i, n := range m {
		go func() {
			defer func() { done <- struct{}{} }()
			nctx, cancel := context.WithTimeout(ctx, Timeout)
			defer cancel()
			errs[i] = n.Notify(nctx, a)
		}()
	}
	for range m {
		<-done
	}
	return errors.Join(errs...)
}

// FromConfig builds the notifiers named in alerting.notifiers, reading their secrets.
func FromConfig(names []string, s secrets.Secrets, client *http.Client) (Multi, error) {
	ctx := context.Background()
	var out Multi
	var errs []error
	for _, name := range names {
		switch name {
		case config.NotifierTelegram:
			token, err1 := s.Get(ctx, secrets.TelegramBotToken)
			chat, err2 := s.Get(ctx, secrets.TelegramChatID)
			if err := errors.Join(err1, err2); err != nil {
				errs = append(errs, fmt.Errorf("telegram: %w", err))
				continue
			}
			out = append(out, &Telegram{Token: token, ChatID: chat, Client: client})
		case config.NotifierDiscord:
			hook, err := s.Get(ctx, secrets.DiscordWebhookURL)
			if err != nil {
				errs = append(errs, fmt.Errorf("discord: %w", err))
				continue
			}
			out = append(out, &Discord{WebhookURL: hook, Client: client})
		default:
			errs = append(errs, fmt.Errorf("unknown notifier %q", name))
		}
	}
	return out, errors.Join(errs...)
}

// NewHTTPClient is the client notifiers use when none is given.
func NewHTTPClient() *http.Client { return &http.Client{Timeout: 2 * Timeout} }

// Telegram sends alerts with the Bot API's sendMessage.
type Telegram struct {
	Token  string
	ChatID string
	// BaseURL defaults to https://api.telegram.org (tests point it elsewhere).
	BaseURL string
	Client  *http.Client
}

// Notify implements Notifier.
func (t *Telegram) Notify(ctx context.Context, a Alert) error {
	base := t.BaseURL
	if base == "" {
		base = "https://api.telegram.org"
	}
	body := map[string]any{
		"chat_id":              t.ChatID,
		"text":                 a.Text(),
		"link_preview_options": map[string]bool{"is_disabled": true},
	}
	err := post(ctx, t.Client, base+"/bot"+t.Token+"/sendMessage", body)
	if err != nil {
		return fmt.Errorf("telegram: %w", redact(err, t.Token))
	}
	return nil
}

// Discord sends alerts to a channel webhook.
type Discord struct {
	WebhookURL string
	Client     *http.Client
}

// Notify implements Notifier.
func (d *Discord) Notify(ctx context.Context, a Alert) error {
	body := map[string]any{
		"content":          a.Text(),
		"allowed_mentions": map[string][]string{"parse": {}},
	}
	err := post(ctx, d.Client, d.WebhookURL, body)
	if err != nil {
		secret := d.WebhookURL
		if u, perr := url.Parse(d.WebhookURL); perr == nil {
			secret = u.Path // the id and token; also covers a differently encoded URL
		}
		return fmt.Errorf("discord: %w", redact(redact(err, d.WebhookURL), secret))
	}
	return nil
}

// post sends JSON and fails on any non-2xx status. The error carries the status and the
// start of the response body, never the URL.
func post(ctx context.Context, client *http.Client, target string, body any) error {
	if client == nil {
		client = NewHTTPClient()
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(payload))
	if err != nil {
		return errors.New("invalid notifier URL")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err // drop the URL
		}
		return fmt.Errorf("send: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		return nil
	}
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
	return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(snippet)))
}

// redact replaces secret in err's message. It returns err itself (keeping errors.Is) when
// the secret isn't there.
func redact(err error, secret string) error {
	if err == nil || secret == "" || !strings.Contains(err.Error(), secret) {
		return err
	}
	return redactedError{msg: strings.ReplaceAll(err.Error(), secret, "[redacted]"), err: err}
}

type redactedError struct {
	msg string
	err error
}

func (e redactedError) Error() string { return e.msg }

// Is keeps errors.Is(err, context.DeadlineExceeded) and the like working without exposing
// the original message through Unwrap.
func (e redactedError) Is(target error) bool { return errors.Is(e.err, target) }
