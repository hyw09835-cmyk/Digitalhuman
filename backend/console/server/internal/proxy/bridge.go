package proxy

import (
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// Bridge reverse-proxies live-engine traffic to the Python bridge.
type Bridge struct {
	Target *url.URL
	Proxy  *httputil.ReverseProxy
	client *http.Client
}

func NewBridge(raw string) (*Bridge, error) {
	u, err := url.Parse(strings.TrimRight(raw, "/"))
	if err != nil {
		return nil, err
	}
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   8 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          64,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   8 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: 120 * time.Second,
	}
	p := httputil.NewSingleHostReverseProxy(u)
	p.Transport = transport
	orig := p.Director
	p.Director = func(req *http.Request) {
		orig(req)
		req.Host = u.Host
		req.Header.Del("Accept-Encoding")
	}
	p.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":"直播桥未连接，请先启动 Python 桥 (:8795)","detail":` + quoteJSON(err.Error()) + `}`))
	}
	return &Bridge{
		Target: u,
		Proxy:  p,
		client: &http.Client{Transport: transport, Timeout: 120 * time.Second},
	}, nil
}

func quoteJSON(s string) string {
	b := strings.Builder{}
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '\\', '"':
			b.WriteByte('\\')
			b.WriteRune(r)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

func (b *Bridge) Handler() gin.HandlerFunc {
	return func(c *gin.Context) {
		b.Proxy.ServeHTTP(c.Writer, c.Request)
	}
}

// Client returns the HTTP client used for bridge round-trips.
func (b *Bridge) Client() *http.Client {
	return b.client
}

// RoundTrip forwards the current Gin request to the bridge and returns the raw response
// without writing it. Caller may mutate the body then WriteResponse.
func (b *Bridge) RoundTrip(c *gin.Context) (status int, header http.Header, body []byte, err error) {
	path := c.Request.URL.Path
	if q := c.Request.URL.RawQuery; q != "" {
		path += "?" + q
	}
	target := strings.TrimRight(b.Target.String(), "/") + path
	req, err := http.NewRequestWithContext(c.Request.Context(), c.Request.Method, target, c.Request.Body)
	if err != nil {
		return 0, nil, nil, err
	}
	for k, vs := range c.Request.Header {
		if strings.EqualFold(k, "Host") || strings.EqualFold(k, "Accept-Encoding") {
			continue
		}
		for _, v := range vs {
			req.Header.Add(k, v)
		}
	}
	req.Host = b.Target.Host
	resp, err := b.client.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()
	body, err = io.ReadAll(resp.Body)
	if err != nil {
		return resp.StatusCode, resp.Header.Clone(), nil, err
	}
	return resp.StatusCode, resp.Header.Clone(), body, nil
}

// WriteResponse copies a captured bridge response to the client.
func WriteResponse(c *gin.Context, status int, header http.Header, body []byte) {
	skip := map[string]bool{
		"Content-Length":    true,
		"Content-Encoding":  true,
		"Transfer-Encoding": true,
	}
	for k, vs := range header {
		if skip[http.CanonicalHeaderKey(k)] {
			continue
		}
		for _, v := range vs {
			c.Writer.Header().Add(k, v)
		}
	}
	if len(body) > 0 && c.Writer.Header().Get("Content-Type") == "" {
		c.Writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	}
	c.Writer.WriteHeader(status)
	if len(body) > 0 {
		_, _ = c.Writer.Write(body)
	}
}

// ShouldProxyAPI reports whether an /api/... path belongs to the live bridge
// (i.e. not owned by the console account service).
func ShouldProxyAPI(path string) bool {
	p := path
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	switch {
	case p == "/api/health", strings.HasPrefix(p, "/api/health/"):
		return false
	case strings.HasPrefix(p, "/api/auth/"):
		return false
	case strings.HasPrefix(p, "/api/wallet/"):
		return false
	default:
		return strings.HasPrefix(p, "/api/")
	}
}
