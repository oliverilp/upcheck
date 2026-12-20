// Package config parses and validates config.yaml: the monitored endpoints and alerting.
package config

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"go.yaml.in/yaml/v4"
)

// Limits and defaults. MaxEndpoints keeps one checker run inside the table's provisioned
// write capacity (4 WCU per endpoint per minute against 5 WCU/s).
const (
	MaxEndpoints             = 50
	DefaultTimeout           = 10 * time.Second
	MinTimeout               = 1 * time.Second
	MaxTimeout               = 15 * time.Second
	DefaultFailureThreshold  = 2
	DefaultRecoveryThreshold = 1
	MaxThreshold             = 10
	DefaultSiteTitle         = "upcheck"
	DefaultSiteDescription   = "Live status and uptime of monitored services."
	MaxSiteTitle             = 60
	MaxSiteDescription       = 300
)

// Notifier names accepted in alerting.notifiers.
const (
	NotifierTelegram = "telegram"
	NotifierDiscord  = "discord"
)

// Config is the validated configuration.
type Config struct {
	Site      Site
	Alerting  Alerting
	Endpoints []Endpoint
}

// Site describes the public status page. Title, Description and LogoURL are published in
// status.json, so one web build serves every deployment.
type Site struct {
	// URL of the status page without a trailing slash, or "" when not set.
	URL string
	// Title is shown in the header, the footer and the browser tab.
	Title string
	// Description is the page's meta description.
	Description string
	// LogoURL replaces the default mark in the header: an http(s) URL or a path such as
	// /logo.svg. "" when not set.
	LogoURL string
}

// Alerting holds the flap-protection thresholds and the enabled notifiers.
type Alerting struct {
	FailureThreshold  int
	RecoveryThreshold int
	Notifiers         []string
}

// Endpoint is one monitored HTTP endpoint.
type Endpoint struct {
	ID             string
	Name           string
	Group          string
	URL            string
	Method         string
	ExpectedStatus StatusSet
	Timeout        time.Duration
	Keyword        string
}

// StatusRange is an inclusive range of HTTP status codes.
type StatusRange struct{ Min, Max int }

// StatusSet is the list of acceptable HTTP status codes.
type StatusSet []StatusRange

// Contains reports whether code is in the set.
func (s StatusSet) Contains(code int) bool {
	for _, r := range s {
		if code >= r.Min && code <= r.Max {
			return true
		}
	}
	return false
}

// String formats the set the way config.yaml writes it, for example "200, 300-399".
func (s StatusSet) String() string {
	parts := make([]string, len(s))
	for i, r := range s {
		if r.Min == r.Max {
			parts[i] = strconv.Itoa(r.Min)
		} else {
			parts[i] = fmt.Sprintf("%d-%d", r.Min, r.Max)
		}
	}
	return strings.Join(parts, ", ")
}

// Endpoint returns the endpoint with the given id.
func (c Config) Endpoint(id string) (Endpoint, bool) {
	for _, ep := range c.Endpoints {
		if ep.ID == id {
			return ep, true
		}
	}
	return Endpoint{}, false
}

// The YAML shape. Pointers tell "missing" (use the default) from an explicit zero.
type rawConfig struct {
	Site      rawSite       `yaml:"site"`
	Alerting  rawAlerting   `yaml:"alerting"`
	Endpoints []rawEndpoint `yaml:"endpoints"`
}

type rawSite struct {
	URL         string  `yaml:"url"`
	Title       *string `yaml:"title"`
	Description *string `yaml:"description"`
	LogoURL     string  `yaml:"logoUrl"`
}

type rawAlerting struct {
	FailureThreshold  *int     `yaml:"failureThreshold"`
	RecoveryThreshold *int     `yaml:"recoveryThreshold"`
	Notifiers         []string `yaml:"notifiers"`
}

type rawEndpoint struct {
	ID             string   `yaml:"id"`
	Name           string   `yaml:"name"`
	Group          string   `yaml:"group"`
	URL            string   `yaml:"url"`
	Method         string   `yaml:"method"`
	ExpectedStatus []string `yaml:"expectedStatus"`
	Timeout        string   `yaml:"timeout"`
	Keyword        string   `yaml:"keyword"`
}

var idPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

// Parse decodes config.yaml strictly (unknown keys are errors), applies defaults and
// validates everything, reporting every problem at once.
func Parse(data []byte) (Config, error) {
	var raw rawConfig
	if err := yaml.Load(data, &raw, yaml.WithKnownFields()); err != nil {
		return Config{}, fmt.Errorf("invalid config: %w", err)
	}

	var errs []error
	fail := func(format string, args ...any) { errs = append(errs, fmt.Errorf(format, args...)) }

	cfg := Config{
		Site: Site{Title: DefaultSiteTitle, Description: DefaultSiteDescription},
		Alerting: Alerting{
			FailureThreshold:  DefaultFailureThreshold,
			RecoveryThreshold: DefaultRecoveryThreshold,
			Notifiers:         []string{},
		},
	}

	if raw.Site.URL != "" {
		if _, err := parseHTTPURL(raw.Site.URL); err != nil {
			fail("site.url: %v", err)
		}
		cfg.Site.URL = strings.TrimRight(raw.Site.URL, "/")
	}
	if p := raw.Site.Title; p != nil {
		cfg.Site.Title = strings.TrimSpace(*p)
	}
	if n := utf8.RuneCountInString(cfg.Site.Title); n == 0 || n > MaxSiteTitle {
		fail("site.title: must be 1 to %d characters, got %d", MaxSiteTitle, n)
	}
	if p := raw.Site.Description; p != nil {
		cfg.Site.Description = strings.TrimSpace(*p)
	}
	if n := utf8.RuneCountInString(cfg.Site.Description); n > MaxSiteDescription {
		fail("site.description: must be at most %d characters, got %d", MaxSiteDescription, n)
	}
	if raw.Site.LogoURL != "" {
		if err := checkLogoURL(raw.Site.LogoURL); err != nil {
			fail("site.logoUrl: %v", err)
		}
		cfg.Site.LogoURL = raw.Site.LogoURL
	}

	if p := raw.Alerting.FailureThreshold; p != nil {
		cfg.Alerting.FailureThreshold = *p
	}
	if p := raw.Alerting.RecoveryThreshold; p != nil {
		cfg.Alerting.RecoveryThreshold = *p
	}
	if t := cfg.Alerting.FailureThreshold; t < 1 || t > MaxThreshold {
		fail("alerting.failureThreshold: must be between 1 and %d, got %d", MaxThreshold, t)
	}
	if t := cfg.Alerting.RecoveryThreshold; t < 1 || t > MaxThreshold {
		fail("alerting.recoveryThreshold: must be between 1 and %d, got %d", MaxThreshold, t)
	}
	seenNotifier := map[string]bool{}
	for i, n := range raw.Alerting.Notifiers {
		switch {
		case n != NotifierTelegram && n != NotifierDiscord:
			fail("alerting.notifiers[%d]: unknown notifier %q (want %s or %s)", i, n, NotifierTelegram, NotifierDiscord)
		case seenNotifier[n]:
			fail("alerting.notifiers[%d]: %q is listed twice", i, n)
		default:
			seenNotifier[n] = true
			cfg.Alerting.Notifiers = append(cfg.Alerting.Notifiers, n)
		}
	}

	switch n := len(raw.Endpoints); {
	case n == 0:
		fail("endpoints: at least one endpoint is required")
	case n > MaxEndpoints:
		fail("endpoints: at most %d endpoints are supported, got %d", MaxEndpoints, n)
	}

	seenID := map[string]int{}
	for i, re := range raw.Endpoints {
		ep, epErrs := parseEndpoint(re)
		for _, err := range epErrs {
			fail("endpoints[%d] (%s): %v", i, displayID(re.ID), err)
		}
		if first, dup := seenID[re.ID]; dup && re.ID != "" {
			fail("endpoints[%d] (%s): id is already used by endpoints[%d]", i, re.ID, first)
		} else {
			seenID[re.ID] = i
		}
		cfg.Endpoints = append(cfg.Endpoints, ep)
	}

	if len(errs) > 0 {
		return Config{}, fmt.Errorf("invalid config:\n%w", errors.Join(errs...))
	}
	return cfg, nil
}

func parseEndpoint(re rawEndpoint) (Endpoint, []error) {
	var errs []error
	fail := func(format string, args ...any) { errs = append(errs, fmt.Errorf(format, args...)) }

	ep := Endpoint{
		ID:      re.ID,
		Name:    strings.TrimSpace(re.Name),
		Group:   strings.TrimSpace(re.Group),
		URL:     re.URL,
		Method:  strings.ToUpper(strings.TrimSpace(re.Method)),
		Timeout: DefaultTimeout,
		Keyword: re.Keyword,
	}

	if !idPattern.MatchString(re.ID) {
		fail("id: must match %s", idPattern)
	}
	if ep.Name == "" {
		fail("name: is required")
	}
	if ep.Group == "" {
		fail("group: is required")
	}
	if _, err := parseHTTPURL(re.URL); err != nil {
		fail("url: %v", err)
	}

	switch ep.Method {
	case "":
		ep.Method = http.MethodGet
	case http.MethodGet, http.MethodHead:
	default:
		fail("method: must be GET or HEAD, got %q", re.Method)
	}
	if ep.Keyword != "" && ep.Method == http.MethodHead {
		fail("keyword: needs method GET (a HEAD response has no body)")
	}

	if re.Timeout != "" {
		d, err := time.ParseDuration(re.Timeout)
		switch {
		case err != nil:
			fail("timeout: %q is not a duration like 10s", re.Timeout)
		case d < MinTimeout || d > MaxTimeout:
			fail("timeout: must be between %s and %s, got %s", MinTimeout, MaxTimeout, d)
		default:
			ep.Timeout = d
		}
	}

	if len(re.ExpectedStatus) == 0 {
		ep.ExpectedStatus = StatusSet{{Min: 200, Max: 399}}
	}
	for i, s := range re.ExpectedStatus {
		r, err := parseStatusRange(s)
		if err != nil {
			fail("expectedStatus[%d]: %v", i, err)
			continue
		}
		ep.ExpectedStatus = append(ep.ExpectedStatus, r)
	}
	return ep, errs
}

func parseStatusRange(s string) (StatusRange, error) {
	s = strings.TrimSpace(s)
	lo, hi, isRange := strings.Cut(s, "-")
	minCode, err1 := strconv.Atoi(strings.TrimSpace(lo))
	maxCode, err2 := minCode, error(nil)
	if isRange {
		maxCode, err2 = strconv.Atoi(strings.TrimSpace(hi))
	}
	switch {
	case err1 != nil || err2 != nil:
		return StatusRange{}, fmt.Errorf("%q is not a status code or a range like 200-299", s)
	case minCode < 100 || maxCode > 599:
		return StatusRange{}, fmt.Errorf("%q is outside 100-599", s)
	case minCode > maxCode:
		return StatusRange{}, fmt.Errorf("%q has its bounds the wrong way round", s)
	}
	return StatusRange{Min: minCode, Max: maxCode}, nil
}

func parseHTTPURL(s string) (*url.URL, error) {
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("must be an absolute http(s) URL, got %q", s)
	}
	return u, nil
}

// checkLogoURL accepts an absolute http(s) URL or an absolute path on the status page's own
// origin, such as /logo.svg. Protocol-relative URLs ("//host") are rejected.
func checkLogoURL(s string) error {
	if strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") {
		if _, err := url.Parse(s); err != nil {
			return fmt.Errorf("%q is not a valid path", s)
		}
		return nil
	}
	if _, err := parseHTTPURL(s); err != nil {
		return fmt.Errorf("must be an absolute http(s) URL or a path starting with /, got %q", s)
	}
	return nil
}

func displayID(id string) string {
	if id == "" {
		return "no id"
	}
	return id
}
