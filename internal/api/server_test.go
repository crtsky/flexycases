package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestHandlerRegistersWithoutConflicts guards against ServeMux pattern
// conflicts. Registering a methodless "/api/" fallback together with "GET /"
// made the server panic at startup during the first Docker run.
func TestHandlerRegistersWithoutConflicts(t *testing.T) {
	server := New(nil, nil, slog.Default(), http.NotFoundHandler(), "test", nil)
	handler := server.Handler()
	if handler == nil {
		t.Fatal("expected a handler")
	}
}

func TestUnknownAPIPathReturnsJSON404(t *testing.T) {
	server := New(nil, nil, slog.Default(), http.NotFoundHandler(), "test", nil)
	request := httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", response.Code)
	}
	if contentType := response.Header().Get("Content-Type"); contentType != "application/json; charset=utf-8" {
		t.Fatalf("expected JSON content type, got %q", contentType)
	}
}
