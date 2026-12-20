package probe

import (
	"context"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
)

var runAt = time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

func endpoint(u string, mod ...func(*config.Endpoint)) config.Endpoint {
	ep := config.Endpoint{
		ID: "ep", Name: "EP", Group: "G", URL: u, Method: http.MethodGet,
		ExpectedStatus: config.StatusSet{{Min: 200, Max: 399}},
		Timeout:        2 * time.Second,
	}
	for _, m := range mod {
		m(&ep)
	}
	return ep
}

// probe runs one check and asserts the reason never leaks the target's address.
func probe(t *testing.T, p *HTTP, ep config.Endpoint) monitor.CheckResult {
	t.Helper()
	r := p.Probe(context.Background(), ep, runAt)
	if r.EndpointID != "ep" || !r.At.Equal(runAt) {
		t.Errorf("result identity = %q at %s", r.EndpointID, r.At)
	}
	u, _ := url.Parse(ep.URL)
	for _, secret := range []string{ep.URL, u.Host, u.Hostname()} {
		if secret != "" && strings.Contains(r.Reason, secret) {
			t.Errorf("reason %q leaks %q", r.Reason, secret)
		}
	}
	return r
}

func server(t *testing.T, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return srv
}

func TestProbeOK(t *testing.T) {
	var gotUA, gotMethod string
	srv := server(t, func(w http.ResponseWriter, r *http.Request) {
		gotUA, gotMethod = r.UserAgent(), r.Method
		_, _ = io.WriteString(w, "hello")
	})
	r := probe(t, NewHTTP(), endpoint(srv.URL))
	if !r.OK || r.StatusCode != http.StatusOK || r.Reason != "" || r.Latency <= 0 {
		t.Fatalf("result = %+v", r)
	}
	if gotUA != UserAgent || gotMethod != http.MethodGet {
		t.Errorf("request: UA %q, method %q", gotUA, gotMethod)
	}
}

func TestProbeHEAD(t *testing.T) {
	srv := server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	r := probe(t, NewHTTP(), endpoint(srv.URL, func(e *config.Endpoint) { e.Method = http.MethodHead }))
	if !r.OK {
		t.Fatalf("result = %+v", r)
	}
}

func TestProbeStatusCodes(t *testing.T) {
	tests := []struct {
		name       string
		code       int
		expected   config.StatusSet
		wantOK     bool
		wantReason string
	}{
		{"503 fails", 503, nil, false, "HTTP 503 Service Unavailable"},
		{"502 fails", 502, nil, false, "HTTP 502 Bad Gateway"},
		{"204 is up by default", 204, nil, true, ""},
		{"204 fails a custom set", 204, config.StatusSet{{Min: 200, Max: 200}}, false, "HTTP 204 No Content"},
		{"418 passes a custom set", 418, config.StatusSet{{Min: 418, Max: 418}}, true, ""},
		{"unknown code", 599, nil, false, "HTTP 599"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := server(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(tt.code) })
			ep := endpoint(srv.URL, func(e *config.Endpoint) {
				if tt.expected != nil {
					e.ExpectedStatus = tt.expected
				}
			})
			r := probe(t, NewHTTP(), ep)
			if r.OK != tt.wantOK || r.Reason != tt.wantReason || r.StatusCode != tt.code {
				t.Fatalf("result = %+v", r)
			}
		})
	}
}

func TestProbeDoesNotFollowRedirects(t *testing.T) {
	srv := server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/broken", http.StatusMovedPermanently)
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	})
	r := probe(t, NewHTTP(), endpoint(srv.URL))
	if !r.OK || r.StatusCode != http.StatusMovedPermanently {
		t.Fatalf("result = %+v, want a passing 301", r)
	}
}

func TestProbeKeyword(t *testing.T) {
	big := strings.Repeat("a", MaxBodyBytes) + "needle"
	srv := server(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/big":
			_, _ = io.WriteString(w, big)
		default:
			_, _ = io.WriteString(w, "<html>status: pong</html>")
		}
	})
	withKeyword := func(k string) func(*config.Endpoint) { return func(e *config.Endpoint) { e.Keyword = k } }

	if r := probe(t, NewHTTP(), endpoint(srv.URL, withKeyword("pong"))); !r.OK {
		t.Errorf("keyword hit: %+v", r)
	}
	if r := probe(t, NewHTTP(), endpoint(srv.URL, withKeyword("PONG"))); r.OK || r.Reason != ReasonKeywordMissing {
		t.Errorf("keyword miss (case-sensitive): %+v", r)
	}
	if r := probe(t, NewHTTP(), endpoint(srv.URL+"/big", withKeyword("needle"))); r.OK || r.Reason != ReasonKeywordMissing {
		t.Errorf("keyword past 1 MiB: %+v", r)
	}
}

func TestProbeTimeout(t *testing.T) {
	srv := server(t, func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	})
	r := probe(t, NewHTTP(), endpoint(srv.URL, func(e *config.Endpoint) { e.Timeout = time.Second }))
	if r.OK || r.Reason != "Timed out after 1s" {
		t.Fatalf("result = %+v", r)
	}
	if r.Latency < 900*time.Millisecond || r.Latency > 2*time.Second {
		t.Errorf("latency = %s, want about 1s", r.Latency)
	}
}

func TestProbeConnectionRefused(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	r := probe(t, NewHTTP(), endpoint("http://"+addr))
	if r.OK || r.Reason != ReasonConnRefused || r.StatusCode != 0 {
		t.Fatalf("result = %+v", r)
	}
}

func TestProbeTLS(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(srv.Close)

	// The test server's certificate isn't in the system roots.
	if r := probe(t, NewHTTP(), endpoint(srv.URL)); r.OK || r.Reason != ReasonCertUntrusted {
		t.Errorf("self-signed: %+v", r)
	}

	trusting := NewHTTP()
	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	trusting.Client.Transport.(*http.Transport).TLSClientConfig.RootCAs = pool
	if r := probe(t, trusting, endpoint(srv.URL)); !r.OK {
		t.Errorf("trusted: %+v", r)
	}

	// The certificate is for 127.0.0.1 and example.com, not "localhost".
	port := srv.Listener.Addr().(*net.TCPAddr).Port
	if r := probe(t, trusting, endpoint(fmt.Sprintf("https://localhost:%d", port))); r.OK || r.Reason != ReasonCertHostname {
		t.Errorf("hostname mismatch: %+v", r)
	}

	// Plain HTTP spoken to a TLS port: Go's TLS server answers 400.
	if r := probe(t, NewHTTP(), endpoint(strings.Replace(srv.URL, "https://", "http://", 1))); r.OK || r.Reason != "HTTP 400 Bad Request" {
		t.Errorf("plain HTTP to a TLS port: %+v", r)
	}
	// TLS spoken to a plain HTTP port.
	plain := server(t, func(http.ResponseWriter, *http.Request) {})
	if r := probe(t, NewHTTP(), endpoint(strings.Replace(plain.URL, "http://", "https://", 1))); r.OK || r.Reason != ReasonTLSHandshake {
		t.Errorf("TLS to an HTTP port: %+v", r)
	}
}

func TestProbeCancelled(t *testing.T) {
	srv := server(t, func(http.ResponseWriter, *http.Request) {})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := NewHTTP().Probe(ctx, endpoint(srv.URL), runAt)
	if r.OK || r.Reason != ReasonCancelled {
		t.Fatalf("result = %+v", r)
	}
}

func TestProbeInvalidRequest(t *testing.T) {
	r := probe(t, NewHTTP(), endpoint("http://example.com", func(e *config.Endpoint) { e.Method = "BAD METHOD" }))
	if r.OK || r.Reason != ReasonInvalidRequest {
		t.Fatalf("result = %+v", r)
	}
}

// Reason must map errors from deep inside net/http without ever echoing their text.
func TestReasonNeverEchoesTheError(t *testing.T) {
	const host = "secret.home.internal"
	wrap := func(err error) error {
		return &url.Error{Op: "Get", URL: "https://" + host + "/x", Err: err}
	}
	opErr := func(err error) error {
		return &net.OpError{Op: "dial", Net: "tcp", Addr: &net.TCPAddr{IP: net.IPv4(10, 0, 0, 9), Port: 443}, Err: err}
	}
	tests := []struct {
		err  error
		want string
	}{
		{wrap(context.DeadlineExceeded), "Timed out after 10s"},
		{wrap(context.Canceled), ReasonCancelled},
		{wrap(opErr(&net.DNSError{Err: "no such host", Name: host, IsNotFound: true})), ReasonDNSNotFound},
		{wrap(opErr(&net.DNSError{Err: "server misbehaving", Name: host})), ReasonDNSFailed},
		{wrap(opErr(syscall.ECONNREFUSED)), ReasonConnRefused},
		{wrap(opErr(syscall.ECONNRESET)), ReasonConnReset},
		{wrap(opErr(syscall.EHOSTUNREACH)), ReasonHostUnreachable},
		{wrap(opErr(syscall.ENETUNREACH)), ReasonNetUnreachable},
		{wrap(x509.CertificateInvalidError{Reason: x509.Expired}), ReasonCertExpired},
		{wrap(x509.HostnameError{Host: host, Certificate: &x509.Certificate{}}), ReasonCertHostname},
		{wrap(x509.UnknownAuthorityError{}), ReasonCertUntrusted},
		{wrap(x509.CertificateInvalidError{Reason: x509.NotAuthorizedToSign}), ReasonCertInvalid},
		{wrap(io.ErrUnexpectedEOF), ReasonConnClosed},
		{wrap(errors.New("net/http: TLS handshake timeout")), ReasonRequestFailed},
		{wrap(fmt.Errorf("malformed HTTP response %q from %s", "x", host)), ReasonMalformed},
		{wrap(errors.New("something new at " + host)), ReasonRequestFailed},
	}
	for _, tt := range tests {
		got := Reason(tt.err, 10*time.Second+3*time.Millisecond)
		if got != tt.want {
			t.Errorf("Reason(%v) = %q, want %q", tt.err, got, tt.want)
		}
		if strings.Contains(got, host) || strings.Contains(got, "10.0.0.9") {
			t.Errorf("Reason leaked the address: %q", got)
		}
	}
}

func TestRoundDuration(t *testing.T) {
	for in, want := range map[time.Duration]string{
		2549 * time.Millisecond:  "2.5s",
		1001 * time.Millisecond:  "1s",
		10400 * time.Millisecond: "10s",
		14600 * time.Millisecond: "15s",
	} {
		if got := roundDuration(in).String(); got != want {
			t.Errorf("roundDuration(%s) = %s, want %s", in, got, want)
		}
	}
}
