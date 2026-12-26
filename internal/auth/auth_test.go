package auth

import (
	"errors"
	"testing"
	"time"
)

func TestAuthenticateAndSession(t *testing.T) {
	manager, err := New("admin", "secret", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if !manager.Authenticate("admin", "secret") {
		t.Fatal("valid credentials rejected")
	}
	if manager.Authenticate("admin", "wrong") || manager.Authenticate("root", "secret") {
		t.Fatal("invalid credentials accepted")
	}
	now := time.Unix(1_700_000_000, 0)
	token, expires, err := manager.Issue(now)
	if err != nil {
		t.Fatal(err)
	}
	if !expires.After(now) {
		t.Fatalf("session must expire in the future, got %s", expires)
	}
	user, err := manager.Verify(token, now)
	if err != nil || user != "admin" {
		t.Fatalf("verify failed: user=%q err=%v", user, err)
	}
	if _, err := manager.Verify(token, expires.Add(time.Second)); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expired token accepted: %v", err)
	}
	if _, err := manager.Verify(token+"x", now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("tampered token accepted: %v", err)
	}
	other, _ := New("admin", "other", time.Hour)
	if _, err := other.Verify(token, now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("token accepted after password change: %v", err)
	}
}
