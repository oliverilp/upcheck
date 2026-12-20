// Package probe runs the HTTP checks. A failed check is a result, not an error, and its
// reason comes from a fixed vocabulary: incident reasons are public (/api/incidents), and
// Go's error strings contain URLs and hostnames that must stay private.
package probe

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"syscall"
	"time"

	"github.com/oliverilp/upcheck/app/internal/config"
	"github.com/oliverilp/upcheck/app/internal/monitor"
)

// Prober checks one endpoint.
type Prober interface {
	// Probe checks ep once. at is the run's timestamp, copied into the result.
	Probe(ctx context.Context, ep config.Endpoint, at time.Time) monitor.CheckResult
}

const (
	// UserAgent identifies upcheck to the monitored services.
	UserAgent = "upcheck/1.0"
	// MaxBodyBytes is how much of a body is searched for the keyword.
	MaxBodyBytes = 1 << 20
)

// Reasons for failed checks (besides "HTTP <code> <text>" and "Timed out after <d>").
const (
	ReasonKeywordMissing    = "Expected keyword not found in response body"
	ReasonConnRefused       = "Connection refused"
	ReasonConnReset         = "Connection reset by peer"
	ReasonConnClosed        = "Connection closed unexpectedly"
	ReasonHostUnreachable   = "Host unreachable"
	ReasonNetUnreachable    = "Network unreachable"
	ReasonDNSNotFound       = "DNS lookup failed: no such host"
	ReasonDNSFailed         = "DNS lookup failed"
	ReasonCertExpired       = "TLS certificate expired or not yet valid"
	ReasonCertHostname      = "TLS certificate does not match the hostname"
	ReasonCertUntrusted     = "TLS certificate is not trusted"
	ReasonCertInvalid       = "TLS certificate is invalid"
	ReasonTLSHandshake      = "TLS handshake failed"
	ReasonTLSHandshakeTimer = "TLS handshake timeout"
	ReasonMalformed         = "Malformed HTTP response"
	ReasonCancelled         = "Check cancelled"
	ReasonInvalidRequest    = "Invalid request"
	ReasonRequestFailed     = "Request failed"
)

// HTTP is the real prober. Every check opens a fresh connection (no keep-alive), so the
// latency always includes DNS, TCP and TLS. Redirects are not followed: a 3xx is judged
// against expectedStatus like any other code.
type HTTP struct {
	Client *http.Client
}

// NewHTTP returns a prober with the default transport.
func NewHTTP() *HTTP {
	transport := &http.Transport{
		Proxy:                  nil, // measure the direct path
		DialContext:            (&net.Dialer{KeepAlive: -1}).DialContext,
		DisableKeepAlives:      true,
		ForceAttemptHTTP2:      true,
		MaxResponseHeaderBytes: 1 << 20,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
	}
	return &HTTP{Client: &http.Client{
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}}
}

// Probe implements Prober. Latency is measured to the response headers.
func (p *HTTP) Probe(ctx context.Context, ep config.Endpoint, at time.Time) monitor.CheckResult {
	res := monitor.CheckResult{EndpointID: ep.ID, At: at}

	ctx, cancel := context.WithTimeout(ctx, ep.Timeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, ep.Method, ep.URL, http.NoBody)
	if err != nil {
		res.Reason = ReasonInvalidRequest
		return res
	}
	req.Header.Set("User-Agent", UserAgent)

	start := time.Now()
	resp, err := p.Client.Do(req)
	res.Latency = time.Since(start)
	if err != nil {
		res.Reason = Reason(err, time.Since(start))
		return res
	}
	defer func() { _ = resp.Body.Close() }()

	res.StatusCode = resp.StatusCode
	if !ep.ExpectedStatus.Contains(resp.StatusCode) {
		res.Reason = StatusReason(resp.StatusCode)
		return res
	}

	if ep.Keyword != "" {
		body, err := io.ReadAll(io.LimitReader(resp.Body, MaxBodyBytes))
		if err != nil {
			res.Reason = Reason(err, time.Since(start))
			return res
		}
		if !bytes.Contains(body, []byte(ep.Keyword)) {
			res.Reason = ReasonKeywordMissing
			return res
		}
	}

	res.OK = true
	return res
}

// StatusReason is the reason for an unexpected status code, e.g. "HTTP 502 Bad Gateway".
func StatusReason(code int) string {
	if text := http.StatusText(code); text != "" {
		return fmt.Sprintf("HTTP %d %s", code, text)
	}
	return fmt.Sprintf("HTTP %d", code)
}

// Reason maps a request error to fixed text. It never includes the error's own message,
// which can contain the URL or hostname.
func Reason(err error, elapsed time.Duration) string {
	var (
		netErr      net.Error
		dnsErr      *net.DNSError
		certErr     *tls.CertificateVerificationError
		invalidErr  x509.CertificateInvalidError
		hostnameErr x509.HostnameError
		authErr     x509.UnknownAuthorityError
		recordErr   tls.RecordHeaderError
		alertErr    tls.AlertError
	)
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr) && netErr.Timeout():
		if isTLSHandshakeTimeout(err) {
			return ReasonTLSHandshakeTimer
		}
		return "Timed out after " + roundDuration(elapsed).String()
	case errors.Is(err, context.Canceled):
		return ReasonCancelled
	case errors.As(err, &dnsErr):
		if dnsErr.IsNotFound {
			return ReasonDNSNotFound
		}
		return ReasonDNSFailed
	case errors.Is(err, syscall.ECONNREFUSED):
		return ReasonConnRefused
	case errors.Is(err, syscall.ECONNRESET):
		return ReasonConnReset
	case errors.Is(err, syscall.EHOSTUNREACH):
		return ReasonHostUnreachable
	case errors.Is(err, syscall.ENETUNREACH):
		return ReasonNetUnreachable
	case errors.As(err, &invalidErr) && (invalidErr.Reason == x509.Expired):
		return ReasonCertExpired
	case errors.As(err, &hostnameErr):
		return ReasonCertHostname
	case errors.As(err, &authErr):
		return ReasonCertUntrusted
	case errors.As(err, &certErr), errors.As(err, &invalidErr):
		return ReasonCertInvalid
	case errors.As(err, &recordErr), errors.As(err, &alertErr),
		containsAny(err, "server gave HTTP response to HTTPS client"):
		return ReasonTLSHandshake
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return ReasonConnClosed
	case containsAny(err, "malformed HTTP", "malformed MIME"):
		return ReasonMalformed
	default:
		return ReasonRequestFailed
	}
}

func isTLSHandshakeTimeout(err error) bool { return containsAny(err, "TLS handshake timeout") }

// containsAny looks inside the error text without ever returning it.
func containsAny(err error, subs ...string) bool {
	msg := err.Error()
	for _, s := range subs {
		if strings.Contains(msg, s) {
			return true
		}
	}
	return false
}

// roundDuration rounds to whole seconds, or to 100 ms under 10 s ("2.5s", "10s").
func roundDuration(d time.Duration) time.Duration {
	if d >= 10*time.Second {
		return d.Round(time.Second)
	}
	return d.Round(100 * time.Millisecond)
}
