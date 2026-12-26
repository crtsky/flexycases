// Package auth implements single-user password authentication with signed,
// stateless session cookies. It intentionally has no roles: flexycases is a
// personal/team workspace with one configured login.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

const CookieName = "flexycases_session"

// ErrUnauthorized is returned for invalid credentials or session tokens.
var ErrUnauthorized = errors.New("unauthorized")

// Manager holds the configured credentials and the signing key for sessions.
type Manager struct {
	username string
	password string
	ttl      time.Duration
	key      [32]byte
}

// New creates a session manager. Changing the password invalidates all
// previously issued sessions because the signing key is derived from it.
func New(username, password string, ttl time.Duration) (*Manager, error) {
	if strings.TrimSpace(username) == "" {
		return nil, errors.New("AUTH_USERNAME must not be empty")
	}
	if password == "" {
		return nil, errors.New("AUTH_PASSWORD must not be empty")
	}
	if strings.Contains(username, "|") {
		return nil, errors.New("AUTH_USERNAME must not contain |")
	}
	if ttl <= 0 {
		ttl = 7 * 24 * time.Hour
	}
	m := &Manager{username: username, password: password, ttl: ttl}
	m.key = sha256.Sum256([]byte("flexycases-session-v1\x00" + username + "\x00" + password))
	return m, nil
}

// Username returns the configured login name.
func (m *Manager) Username() string { return m.username }

// TTL returns the configured session lifetime.
func (m *Manager) TTL() time.Duration { return m.ttl }

// Authenticate compares credentials without leaking which field was wrong.
func (m *Manager) Authenticate(username, password string) bool {
	userOK := subtle.ConstantTimeCompare([]byte(username), []byte(m.username))
	passOK := subtle.ConstantTimeCompare([]byte(password), []byte(m.password))
	return userOK&passOK == 1
}

type payload struct {
	Username string `json:"u"`
	Expires  int64  `json:"e"`
}

// Issue creates a signed session token for the configured user.
func (m *Manager) Issue(now time.Time) (string, time.Time, error) {
	expires := now.Add(m.ttl)
	raw, err := json.Marshal(payload{Username: m.username, Expires: expires.Unix()})
	if err != nil {
		return "", time.Time{}, err
	}
	encoded := base64.RawURLEncoding.EncodeToString(raw)
	signature := m.sign(encoded)
	return encoded + "." + signature, expires, nil
}

// Verify checks a cookie token and returns the username.
func (m *Manager) Verify(token string, now time.Time) (string, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", ErrUnauthorized
	}
	expected := m.sign(parts[0])
	if subtle.ConstantTimeCompare([]byte(parts[1]), []byte(expected)) != 1 {
		return "", ErrUnauthorized
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return "", ErrUnauthorized
	}
	var body payload
	if err := json.Unmarshal(raw, &body); err != nil {
		return "", ErrUnauthorized
	}
	if body.Username != m.username || body.Expires <= now.Unix() {
		return "", ErrUnauthorized
	}
	return body.Username, nil
}

func (m *Manager) sign(encoded string) string {
	mac := hmac.New(sha256.New, m.key[:])
	_, _ = mac.Write([]byte("flexycases-session-v1." + encoded))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// CookieMaxAge returns the cookie lifetime in seconds.
func (m *Manager) CookieMaxAge() int {
	return int(m.ttl / time.Second)
}

// DebugString describes the auth configuration without leaking secrets.
func (m *Manager) DebugString() string {
	return fmt.Sprintf("username=%s ttl=%s", m.username, m.ttl)
}
