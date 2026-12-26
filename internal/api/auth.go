package api

import (
	"net/http"
	"strings"
	"time"

	"flexycases/internal/auth"
)

func (s *Server) authMiddleware(next http.Handler) http.Handler {
	if s.authManager == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if path == "/api/health" || path == "/api/auth/status" || path == "/api/auth/login" || path == "/api/auth/logout" || path == "/login" || path == "/login.html" {
			next.ServeHTTP(w, r)
			return
		}
		if strings.HasPrefix(path, "/api/") {
			if _, ok := s.currentUser(r); !ok {
				writeJSON(w, http.StatusUnauthorized, errorEnvelope{Error: errorBody{Code: "unauthorized", Message: "Требуется вход"}})
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if path == "/" || path == "/index.html" {
			if _, ok := s.currentUser(r); !ok {
				http.Redirect(w, r, "/login", http.StatusFound)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) currentUser(r *http.Request) (string, bool) {
	if s.authManager == nil {
		return "", false
	}
	cookie, err := r.Cookie(auth.CookieName)
	if err != nil {
		return "", false
	}
	username, err := s.authManager.Verify(cookie.Value, time.Now())
	if err != nil {
		return "", false
	}
	return username, true
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if username, ok := s.currentUser(r); ok {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "username": username})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.authManager == nil {
		writeJSON(w, http.StatusServiceUnavailable, errorEnvelope{Error: errorBody{Code: "auth_unavailable", Message: "Авторизация не настроена"}})
		return
	}
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !s.decodeJSON(w, r, &input) {
		return
	}
	if !s.authManager.Authenticate(strings.TrimSpace(input.Username), input.Password) {
		// Slow down trivial password guessing without turning the endpoint into
		// a noticeable source of load.
		time.Sleep(200 * time.Millisecond)
		writeJSON(w, http.StatusUnauthorized, errorEnvelope{Error: errorBody{Code: "invalid_credentials", Message: "Неверный логин или пароль"}})
		return
	}
	token, expires, err := s.authManager.Issue(time.Now())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorEnvelope{Error: errorBody{Code: "internal_error", Message: "Не удалось создать сессию"}})
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: auth.CookieName, Value: token, Path: "/", HttpOnly: true,
		Secure: s.secureCookie(r), SameSite: http.SameSiteLaxMode,
		Expires: expires, MaxAge: s.authManager.CookieMaxAge(),
	})
	writeJSON(w, http.StatusOK, map[string]any{"username": s.authManager.Username()})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	http.SetCookie(w, &http.Cookie{
		Name: auth.CookieName, Value: "", Path: "/", HttpOnly: true,
		Secure: s.secureCookie(r), SameSite: http.SameSiteLaxMode,
		Expires: time.Unix(0, 0), MaxAge: -1,
	})
	writeNoContent(w)
}

func (s *Server) handleLoginPage(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.currentUser(r); ok {
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	if s.static == nil {
		http.NotFound(w, r)
		return
	}
	loginRequest := r.Clone(r.Context())
	loginRequest.URL.Path = "/login.html"
	loginRequest.RequestURI = "/login.html"
	s.static.ServeHTTP(w, loginRequest)
}

func (s *Server) secureCookie(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
