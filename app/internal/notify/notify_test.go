package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/secrets"
)

var (
	start = time.Date(2026, 12, 20, 9, 30, 0, 0, time.UTC)
	ep    = config.Endpoint{ID: "website", Name: "Website", Group: "Public", URL: "https://secret-host.example.net/health"}
	down  = Alert{
		Endpoint:   ep,
		Transition: monitor.Transition{EndpointID: "website", From: monitor.StatusUp, To: monitor.StatusDown, At: start, IncidentStart: start, Reason: "HTTP 502 Bad Gateway"},
		PageURL:    "https://status.example.com/endpoints/website",
	}
	up = Alert{
		Endpoint:   ep,
		Transition: monitor.Transition{EndpointID: "website", From: monitor.StatusDown, To: monitor.StatusUp, At: start.Add(65 * time.Minute), IncidentStart: start},
	}
)

func TestText(t *testing.T) {
	want := "🔴 Website is down\nReason: HTTP 502 Bad Gateway\nSince: 2026-12-20 09:30:00 UTC\nhttps://status.example.com/endpoints/website"
	if got := down.Text(); got != want {
		t.Errorf("down text =\n%s\nwant\n%s", got, want)
	}
	want = "🟢 Website is back up\nDown for 1h 5m (since 2026-12-20 09:30 UTC)"
	if got := up.Text(); got != want {
		t.Errorf("up text =\n%s\nwant\n%s", got, want)
	}
	for _, a := range []Alert{down, up} {
		if strings.Contains(a.Text(), "secret-host") {
			t.Error("alert text contains the endpoint URL")
		}
	}
}

func TestHumanDuration(t *testing.T) {
	tests := map[time.Duration]string{
		45 * time.Second:                "45s",
		12*time.Minute + 30*time.Second: "12m",
		2 * time.Hour:                   "2h",
		26*time.Hour + 10*time.Minute:   "1d 2h",
		72 * time.Hour:                  "3d",
	}
	for d, want := range tests {
		if got := HumanDuration(d); got != want {
			t.Errorf("HumanDuration(%s) = %q, want %q", d, got, want)
		}
	}
}

func TestTelegram(t *testing.T) {
	const token = "123456:AAE-secret-token"
	var got struct {
		path string
		body map[string]any
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&got.body)
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	defer srv.Close()

	tg := &Telegram{Token: token, ChatID: "-1001", BaseURL: srv.URL, Client: srv.Client()}
	if err := tg.Notify(context.Background(), down); err != nil {
		t.Fatal(err)
	}
	if got.path != "/bot"+token+"/sendMessage" || got.body["chat_id"] != "-1001" || got.body["text"] != down.Text() {
		t.Errorf("request = %s %v", got.path, got.body)
	}
}

func TestDiscord(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("%s with %q", r.Method, r.Header.Get("Content-Type"))
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	d := &Discord{WebhookURL: srv.URL + "/api/webhooks/1/tok", Client: srv.Client()}
	if err := d.Notify(context.Background(), up); err != nil {
		t.Fatal(err)
	}
	if body["content"] != up.Text() {
		t.Errorf("content = %v", body["content"])
	}
	if am, _ := body["allowed_mentions"].(map[string]any); am == nil {
		t.Error("allowed_mentions missing: a name like @everyone could ping the channel")
	}
}

// Every way a send can fail must keep the credential out of the error.
func TestCredentialsNeverInErrors(t *testing.T) {
	const token = "123456:AAE-secret-token"
	hookPath := "/api/webhooks/987/very-secret-webhook-token"

	refused := closedURL(t)
	slow := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(2 * time.Second):
		}
	}))
	defer slow.Close()
	rejecting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A server that echoes the path back must not leak it either.
		http.Error(w, `{"ok":false,"description":"Unauthorized `+r.URL.Path+`"}`, http.StatusUnauthorized)
	}))
	defer rejecting.Close()

	for name, base := range map[string]string{"refused": refused, "timeout": slow.URL, "rejected": rejecting.URL} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
			defer cancel()

			err := (&Telegram{Token: token, ChatID: "1", BaseURL: base}).Notify(ctx, down)
			if err == nil || strings.Contains(err.Error(), token) || strings.Contains(err.Error(), "AAE-secret") {
				t.Errorf("telegram error = %v", err)
			}
			err = (&Discord{WebhookURL: base + hookPath}).Notify(ctx, down)
			if err == nil || strings.Contains(err.Error(), "very-secret-webhook-token") || strings.Contains(err.Error(), "/987/") {
				t.Errorf("discord error = %v", err)
			}
			if name == "timeout" && !errors.Is(err, context.DeadlineExceeded) {
				t.Errorf("timeout error lost its cause: %v", err)
			}
		})
	}
}

func closedURL(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	return "http://" + addr
}

type recorder struct {
	calls atomic.Int32
	err   error
	wait  time.Duration
}

func (r *recorder) Notify(ctx context.Context, _ Alert) error {
	r.calls.Add(1)
	if r.wait > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(r.wait):
		}
	}
	return r.err
}

func TestMultiSendsToAllAndJoinsErrors(t *testing.T) {
	ok, failing := &recorder{}, &recorder{err: errors.New("boom")}
	err := Multi{ok, failing}.Notify(context.Background(), down)
	if ok.calls.Load() != 1 || failing.calls.Load() != 1 || err == nil || !strings.Contains(err.Error(), "boom") {
		t.Errorf("calls %d/%d, err %v", ok.calls.Load(), failing.calls.Load(), err)
	}
	if err := (Multi{}).Notify(context.Background(), down); err != nil {
		t.Errorf("empty Multi: %v", err)
	}
}

func TestMultiTimesOutEachNotifier(t *testing.T) {
	if testing.Short() {
		t.Skip("waits for the 5 s notifier timeout")
	}
	stuck := &recorder{wait: time.Minute}
	begin := time.Now()
	err := Multi{stuck}.Notify(context.Background(), down)
	if !errors.Is(err, context.DeadlineExceeded) || time.Since(begin) > Timeout+time.Second {
		t.Errorf("err %v after %s", err, time.Since(begin))
	}
}

func TestLog(t *testing.T) {
	var buf bytes.Buffer
	if err := (Log{Logger: slog.New(slog.NewJSONHandler(&buf, nil))}).Notify(context.Background(), down); err != nil {
		t.Fatal(err)
	}
	var line map[string]any
	if err := json.Unmarshal(buf.Bytes(), &line); err != nil {
		t.Fatal(err)
	}
	if line["msg"] != "alert" || line["endpointId"] != "website" || line["to"] != "down" || line["text"] != down.Text() {
		t.Errorf("log line = %v", line)
	}
}

type fakeSecrets map[secrets.Key]string

func (f fakeSecrets) Get(_ context.Context, k secrets.Key) (string, error) {
	if v, ok := f[k]; ok {
		return v, nil
	}
	return "", secrets.ErrMissing
}

func TestFromConfig(t *testing.T) {
	all := fakeSecrets{secrets.TelegramBotToken: "t", secrets.TelegramChatID: "c", secrets.DiscordWebhookURL: "https://d"}
	m, err := FromConfig([]string{"telegram", "discord"}, all, nil)
	if err != nil || len(m) != 2 {
		t.Fatalf("FromConfig = %v, %v", m, err)
	}
	_, err = FromConfig([]string{"telegram", "discord"}, fakeSecrets{}, nil)
	if !errors.Is(err, secrets.ErrMissing) || !strings.Contains(err.Error(), "telegram") || !strings.Contains(err.Error(), "discord") {
		t.Errorf("missing secrets: %v", err)
	}
}
