package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"flexycases/internal/auth"
)

func TestAuthMiddlewareAndLogin(t *testing.T) {
	manager, err := auth.New("admin", "secret", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	server := New(nil, nil, slog.Default(), http.NotFoundHandler(), "test", manager)
	handler := server.Handler()

	request := func(method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	if rec := request(http.MethodGet, "/api/stats", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated API got %d, want 401", rec.Code)
	}
	if rec := request(http.MethodGet, "/", "", nil); rec.Code != http.StatusFound || rec.Header().Get("Location") != "/login" {
		t.Fatalf("unauthenticated root got %d, location %q", rec.Code, rec.Header().Get("Location"))
	}
	if rec := request(http.MethodGet, "/login", "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("login page with not-found static got %d, want 404", rec.Code)
	}
	status := request(http.MethodGet, "/api/auth/status", "", nil)
	if status.Code != http.StatusOK || !strings.Contains(status.Body.String(), `"authenticated":false`) {
		t.Fatalf("anonymous status: %d %s", status.Code, status.Body.String())
	}

	bad := request(http.MethodPost, "/api/auth/login", `{"username":"admin","password":"wrong"}`, nil)
	if bad.Code != http.StatusUnauthorized {
		t.Fatalf("bad login got %d, want 401", bad.Code)
	}
	good := request(http.MethodPost, "/api/auth/login", `{"username":"admin","password":"secret"}`, nil)
	if good.Code != http.StatusOK {
		t.Fatalf("good login got %d: %s", good.Code, good.Body.String())
	}
	var cookie *http.Cookie
	for _, candidate := range good.Result().Cookies() {
		if candidate.Name == auth.CookieName {
			cookie = candidate
		}
	}
	if cookie == nil || cookie.Value == "" || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatalf("login did not set a secure session cookie: %#v", cookie)
	}
	var payload map[string]any
	if err := json.NewDecoder(good.Body).Decode(&payload); err != nil || payload["username"] != "admin" {
		t.Fatalf("login payload: %#v err=%v", payload, err)
	}

	if rec := request(http.MethodGet, "/api/auth/status", "", cookie); !strings.Contains(rec.Body.String(), `"authenticated":true`) {
		t.Fatalf("authenticated status: %d %s", rec.Code, rec.Body.String())
	}
	if rec := request(http.MethodGet, "/api/does-not-exist", "", cookie); rec.Code != http.StatusNotFound {
		t.Fatalf("authenticated unknown API path got %d, want 404", rec.Code)
	}
	tampered := &http.Cookie{Name: cookie.Name, Value: cookie.Value + "x"}
	if rec := request(http.MethodGet, "/api/does-not-exist", "", tampered); rec.Code != http.StatusUnauthorized {
		t.Fatalf("tampered cookie got %d, want 401", rec.Code)
	}

	logout := request(http.MethodPost, "/api/auth/logout", "", cookie)
	if logout.Code != http.StatusNoContent {
		t.Fatalf("logout got %d", logout.Code)
	}
	var cleared *http.Cookie
	for _, candidate := range logout.Result().Cookies() {
		if candidate.Name == auth.CookieName {
			cleared = candidate
		}
	}
	if cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("logout did not clear cookie: %#v", cleared)
	}
}

func TestAuthLoginRequiresJSON(t *testing.T) {
	manager, _ := auth.New("admin", "secret", time.Hour)
	server := New(nil, nil, slog.Default(), http.NotFoundHandler(), "test", manager)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader("not-json"))
	req.Header.Set("Content-Type", "application/json")
	server.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		body, _ := io.ReadAll(rec.Result().Body)
		t.Fatalf("malformed login got %d: %s", rec.Code, body)
	}
}
