package config

import (
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app"
)

func TestParseAppliesDefaults(t *testing.T) {
	cfg, err := Parse([]byte(`
endpoints:
  - id: immich
    name: Immich
    group: Media
    url: https://photos.example.com/
`))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Alerting.FailureThreshold != 2 || cfg.Alerting.RecoveryThreshold != 1 {
		t.Errorf("thresholds = %d/%d, want 2/1", cfg.Alerting.FailureThreshold, cfg.Alerting.RecoveryThreshold)
	}
	if cfg.Alerting.Notifiers == nil || len(cfg.Alerting.Notifiers) != 0 {
		t.Errorf("notifiers = %#v, want empty", cfg.Alerting.Notifiers)
	}
	ep := cfg.Endpoints[0]
	if ep.Method != http.MethodGet || ep.Timeout != 10*time.Second || ep.Keyword != "" {
		t.Errorf("endpoint defaults wrong: %+v", ep)
	}
	if got := ep.ExpectedStatus.String(); got != "200-399" {
		t.Errorf("expectedStatus = %s, want 200-399", got)
	}
	if got, ok := cfg.Endpoint("immich"); !ok || got.Name != "Immich" {
		t.Errorf("Endpoint(immich) = %+v, %v", got, ok)
	}
	if _, ok := cfg.Endpoint("nope"); ok {
		t.Error("Endpoint(nope) found something")
	}
}

func TestParseReadsEveryField(t *testing.T) {
	cfg, err := Parse([]byte(`
site:
  url: https://status.example.com/
alerting:
  failureThreshold: 3
  recoveryThreshold: 2
  notifiers: [telegram, discord]
endpoints:
  - id: jellyfin
    name: Jellyfin
    group: Media
    url: http://jellyfin.example.com/health
    method: head
    expectedStatus: [200, "204", "300-308"]
    timeout: 2500ms
`))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Site.URL != "https://status.example.com" {
		t.Errorf("site.url = %q (trailing slash should be trimmed)", cfg.Site.URL)
	}
	if cfg.Alerting.FailureThreshold != 3 || cfg.Alerting.RecoveryThreshold != 2 {
		t.Errorf("thresholds = %+v", cfg.Alerting)
	}
	if strings.Join(cfg.Alerting.Notifiers, ",") != "telegram,discord" {
		t.Errorf("notifiers = %v", cfg.Alerting.Notifiers)
	}
	ep := cfg.Endpoints[0]
	if ep.Method != http.MethodHead || ep.Timeout != 2500*time.Millisecond {
		t.Errorf("endpoint = %+v", ep)
	}
	if got := ep.ExpectedStatus.String(); got != "200, 204, 300-308" {
		t.Errorf("expectedStatus = %s", got)
	}
	for code, want := range map[int]bool{200: true, 204: true, 301: true, 308: true, 201: false, 309: false} {
		if ep.ExpectedStatus.Contains(code) != want {
			t.Errorf("Contains(%d) = %v, want %v", code, !want, want)
		}
	}
}

func TestParseReportsEveryProblemAtOnce(t *testing.T) {
	_, err := Parse([]byte(`
site:
  url: status.example.com
alerting:
  failureThreshold: 0
  recoveryThreshold: 11
  notifiers: [slack, telegram, telegram]
endpoints:
  - id: Bad_ID
    name: ""
    group: ""
    url: ftp://example.com
    method: POST
    expectedStatus: ["abc", "600", "399-200"]
    timeout: 20s
  - id: ok
    name: OK
    group: G
    url: https://example.com
    method: HEAD
    keyword: hello
    timeout: soon
  - id: ok
    name: Dup
    group: G
    url: https://example.com
`))
	if err == nil {
		t.Fatal("expected validation errors")
	}
	for _, want := range []string{
		"site.url: must be an absolute http(s) URL",
		"alerting.failureThreshold: must be between 1 and 10, got 0",
		"alerting.recoveryThreshold: must be between 1 and 10, got 11",
		`alerting.notifiers[0]: unknown notifier "slack"`,
		`alerting.notifiers[2]: "telegram" is listed twice`,
		"endpoints[0] (Bad_ID): id: must match",
		"endpoints[0] (Bad_ID): name: is required",
		"endpoints[0] (Bad_ID): group: is required",
		"endpoints[0] (Bad_ID): url: must be an absolute http(s) URL",
		`endpoints[0] (Bad_ID): method: must be GET or HEAD, got "POST"`,
		`endpoints[0] (Bad_ID): expectedStatus[0]: "abc" is not a status code`,
		`endpoints[0] (Bad_ID): expectedStatus[1]: "600" is outside 100-599`,
		`endpoints[0] (Bad_ID): expectedStatus[2]: "399-200" has its bounds the wrong way round`,
		"endpoints[0] (Bad_ID): timeout: must be between 1s and 15s, got 20s",
		"endpoints[1] (ok): keyword: needs method GET",
		`endpoints[1] (ok): timeout: "soon" is not a duration`,
		"endpoints[2] (ok): id is already used by endpoints[1]",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error is missing %q\nfull error:\n%v", want, err)
		}
	}
}

func TestParseRejectsUnknownKeys(t *testing.T) {
	_, err := Parse([]byte(`
endpoints:
  - id: a
    name: A
    group: G
    url: https://example.com
    expected_status: [200]
`))
	if err == nil || !strings.Contains(err.Error(), "expected_status") {
		t.Fatalf("want an unknown-field error naming expected_status, got %v", err)
	}
}

func TestParseRequiresEndpoints(t *testing.T) {
	for name, doc := range map[string]string{
		"empty list": "endpoints: []\n",
		"no key":     "alerting:\n  failureThreshold: 2\n",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := Parse([]byte(doc))
			if err == nil || !strings.Contains(err.Error(), "at least one endpoint") {
				t.Fatalf("got %v", err)
			}
		})
	}
}

func TestParseLimitsEndpointCount(t *testing.T) {
	var b strings.Builder
	b.WriteString("endpoints:\n")
	for i := range MaxEndpoints + 1 {
		b.WriteString("  - {id: e" + strconv.Itoa(i) + ", name: E, group: G, url: 'https://example.com'}\n")
	}
	_, err := Parse([]byte(b.String()))
	if err == nil || !strings.Contains(err.Error(), "at most 50 endpoints") {
		t.Fatalf("got %v", err)
	}
}

func TestParseRejectsMalformedYAML(t *testing.T) {
	if _, err := Parse([]byte("endpoints: [\n")); err == nil {
		t.Fatal("expected a YAML error")
	}
	if _, err := Parse(nil); err == nil {
		t.Fatal("expected an error for an empty document")
	}
}

func TestExampleConfigIsValid(t *testing.T) {
	b, err := app.ExampleConfigYAML()
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := Parse(b)
	if err != nil {
		t.Fatalf("config.example.yaml is invalid: %v", err)
	}
	if len(cfg.Endpoints) == 0 {
		t.Fatal("example config has no endpoints")
	}
}
