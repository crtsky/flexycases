// Package api wires the HTTP handlers, middleware and JSON error contract of
// flexycases.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"flexycases/internal/auth"
	"flexycases/internal/render"
	"flexycases/internal/store"
	"flexycases/internal/validate"
)

const (
	maxBodyBytes        = 4 << 20
	maxRestoreBodyBytes = 64 << 20
)

// Server owns all HTTP handlers and their dependencies.
type Server struct {
	store       *store.Store
	renderer    *render.Renderer
	log         *slog.Logger
	static      http.Handler
	version     string
	authManager *auth.Manager
}

// New creates an API server. static serves the embedded single-page frontend.
func New(db *store.Store, renderer *render.Renderer, log *slog.Logger, static http.Handler, version string, authManager *auth.Manager) *Server {
	return &Server{store: db, renderer: renderer, log: log, static: static, version: version, authManager: authManager}
}

// Handler builds the complete HTTP handler, including middleware.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("GET /api/backup", s.handleBackup)
	mux.HandleFunc("POST /api/restore", s.handleRestore)

	mux.HandleFunc("GET /api/stats", s.handleStats)
	mux.HandleFunc("GET /api/search", s.handleSearch)

	mux.HandleFunc("GET /api/value-sets", s.handleListValueSets)
	mux.HandleFunc("POST /api/value-sets", s.handleCreateValueSet)
	mux.HandleFunc("GET /api/value-sets/{id}", s.handleGetValueSet)
	mux.HandleFunc("PUT /api/value-sets/{id}", s.handleUpdateValueSet)
	mux.HandleFunc("DELETE /api/value-sets/{id}", s.handleDeleteValueSet)

	mux.HandleFunc("GET /api/steps", s.handleListSteps)
	mux.HandleFunc("POST /api/steps", s.handleCreateStep)
	mux.HandleFunc("GET /api/steps/{id}", s.handleGetStep)
	mux.HandleFunc("PUT /api/steps/{id}", s.handleUpdateStep)
	mux.HandleFunc("DELETE /api/steps/{id}", s.handleDeleteStep)

	mux.HandleFunc("GET /api/cases", s.handleListCases)
	mux.HandleFunc("POST /api/cases", s.handleCreateCase)
	mux.HandleFunc("GET /api/cases/{id}", s.handleGetCase)
	mux.HandleFunc("GET /api/cases/{id}/render", s.handleRenderCase)
	mux.HandleFunc("PUT /api/cases/{id}", s.handleUpdateCase)
	mux.HandleFunc("DELETE /api/cases/{id}", s.handleDeleteCase)

	mux.HandleFunc("GET /api/suites", s.handleListSuites)
	mux.HandleFunc("POST /api/suites", s.handleCreateSuite)
	mux.HandleFunc("GET /api/suites/{id}", s.handleGetSuite)
	mux.HandleFunc("GET /api/suites/{id}/render", s.handleRenderSuite)
	mux.HandleFunc("PUT /api/suites/{id}", s.handleUpdateSuite)
	mux.HandleFunc("DELETE /api/suites/{id}", s.handleDeleteSuite)

	mux.HandleFunc("GET /api/plans", s.handleListPlans)
	mux.HandleFunc("POST /api/plans", s.handleCreatePlan)
	mux.HandleFunc("GET /api/plans/{id}", s.handleGetPlan)
	mux.HandleFunc("PUT /api/plans/{id}", s.handleUpdatePlan)
	mux.HandleFunc("DELETE /api/plans/{id}", s.handleDeletePlan)
	mux.HandleFunc("GET /api/plans/{id}/render", s.handleRenderPlan)

	// Method-specific fallbacks keep Go's ServeMux pattern precedence valid:
	// a methodless "/api/" conflicts with "GET /" because neither pattern is
	// more specific than the other. Known API routes are more specific still,
	// so they win over these fallbacks.
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		mux.HandleFunc(method+" /api/", s.handleAPINotFound)
	}
	mux.HandleFunc("GET /login", s.handleLoginPage)
	if s.static != nil {
		mux.Handle("GET /", s.static)
	}

	handler := http.Handler(mux)
	handler = s.authMiddleware(handler)
	handler = s.securityHeaders(handler)
	handler = s.recoverer(handler)
	handler = s.logRequests(handler)
	return handler
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	status := http.StatusOK
	body := map[string]string{"status": "ok", "database": "ok", "version": s.version}
	if err := s.store.Ping(ctx); err != nil {
		status = http.StatusServiceUnavailable
		body["status"] = "degraded"
		body["database"] = "unavailable"
		s.log.Error("health check failed", "error", err)
	}
	writeJSON(w, status, body)
}

func (s *Server) handleAPINotFound(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusNotFound, errorEnvelope{
		Error: errorBody{Code: "not_found", Message: "Метод API не найден"},
	})
}

// errorEnvelope is the stable JSON shape of every API error.
type errorEnvelope struct {
	Error errorBody `json:"error"`
}

type errorBody struct {
	Code    string   `json:"code"`
	Message string   `json:"message"`
	Field   string   `json:"field,omitempty"`
	Details []string `json:"details,omitempty"`
}

// fail maps domain errors to HTTP responses. Unknown errors are logged with
// their details and replaced by a generic 500 message.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var validationErr *validate.Error
	if errors.As(err, &validationErr) {
		writeJSON(w, http.StatusBadRequest, errorEnvelope{Error: errorBody{
			Code: "validation_error", Message: validationErr.Message, Field: validationErr.Field,
		}})
		return
	}
	var invalidErr *store.InvalidError
	if errors.As(err, &invalidErr) {
		writeJSON(w, http.StatusBadRequest, errorEnvelope{Error: errorBody{
			Code: "invalid_reference", Message: invalidErr.Message,
		}})
		return
	}
	var inUseErr *store.InUseError
	if errors.As(err, &inUseErr) {
		writeJSON(w, http.StatusConflict, errorEnvelope{Error: errorBody{
			Code: "in_use", Message: inUseErr.Error(), Details: inUseErr.Usages,
		}})
		return
	}
	// A client that aborts a type-ahead request cancels r.Context(). This is
	// normal browser behavior, not a server failure. 499 is a non-standard but
	// widely understood "client closed request" status.
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		writeJSON(w, 499, errorEnvelope{Error: errorBody{
			Code: "request_canceled", Message: "Запрос отменён клиентом",
		}})
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, errorEnvelope{Error: errorBody{
			Code: "not_found", Message: "Объект не найден",
		}})
		return
	}
	if render.IsInvalid(err) {
		writeJSON(w, http.StatusUnprocessableEntity, errorEnvelope{Error: errorBody{
			Code: "render_error", Message: "Не удалось собрать тест-план: " + err.Error(),
		}})
		return
	}
	s.log.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	writeJSON(w, http.StatusInternalServerError, errorEnvelope{Error: errorBody{
		Code: "internal_error", Message: "Внутренняя ошибка сервера",
	}})
}

// decodeJSON reads a size-limited JSON body. Unknown fields are rejected so
// typos cannot silently wipe fields during a full-replacement PUT.
func (s *Server) decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	return s.decodeJSONLimit(w, r, dst, maxBodyBytes)
}

func (s *Server) decodeJSONLimit(w http.ResponseWriter, r *http.Request, dst any, limit int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		s.writeDecodeError(w, err)
		return false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			err = errors.New("в теле запроса несколько JSON-значений")
		}
		s.writeDecodeError(w, err)
		return false
	}
	return true
}

func (s *Server) writeDecodeError(w http.ResponseWriter, err error) {
	var syntaxErr *json.SyntaxError
	var typeErr *json.UnmarshalTypeError
	var maxErr *http.MaxBytesError
	message := "Некорректный JSON: " + err.Error()
	switch {
	case errors.As(err, &syntaxErr):
		message = fmt.Sprintf("Некорректный JSON в позиции %d", syntaxErr.Offset)
	case errors.As(err, &typeErr):
		message = fmt.Sprintf("Поле «%s» имеет неверный тип", typeErr.Field)
	case errors.As(err, &maxErr):
		message = "Тело запроса слишком большое"
	case errors.Is(err, io.EOF):
		message = "Ожидалось тело запроса в формате JSON"
	}
	writeJSON(w, http.StatusBadRequest, errorEnvelope{Error: errorBody{Code: "bad_request", Message: message}})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if status == http.StatusNoContent {
		return
	}
	encoder := json.NewEncoder(w)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(payload)
}

func writeNoContent(w http.ResponseWriter) {
	w.WriteHeader(http.StatusNoContent)
}

func queryParam(r *http.Request, key string) string {
	return strings.TrimSpace(r.URL.Query().Get(key))
}

// securityHeaders adds conservative browser protections. The frontend is
// served from the same origin and uses no inline styles or scripts.
func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := w.Header()
		header.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		header.Set("X-Content-Type-Options", "nosniff")
		header.Set("Referrer-Policy", "no-referrer")
		header.Set("X-Frame-Options", "DENY")
		header.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		next.ServeHTTP(w, r)
	})
}

// responseRecorder tracks status and bytes for structured request logs.
type responseRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (r *responseRecorder) WriteHeader(code int) {
	if r.status == 0 {
		r.status = code
		r.ResponseWriter.WriteHeader(code)
	}
}

func (r *responseRecorder) Write(p []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	n, err := r.ResponseWriter.Write(p)
	r.bytes += n
	return n, err
}

func (r *responseRecorder) statusCode() int {
	if r.status == 0 {
		return http.StatusOK
	}
	return r.status
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		recorder := &responseRecorder{ResponseWriter: w}
		next.ServeHTTP(recorder, r)
		s.log.Info("http request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", recorder.statusCode(),
			"bytes", recorder.bytes,
			"duration", time.Since(started).String(),
		)
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				s.log.Error("panic while handling request",
					"method", r.Method, "path", r.URL.Path,
					"panic", fmt.Sprint(recovered), "stack", string(debug.Stack()),
				)
				recorder, ok := w.(*responseRecorder)
				if ok && recorder.status != 0 {
					return
				}
				writeJSON(w, http.StatusInternalServerError, errorEnvelope{Error: errorBody{
					Code: "internal_error", Message: "Внутренняя ошибка сервера",
				}})
			}
		}()
		next.ServeHTTP(w, r)
	})
}
