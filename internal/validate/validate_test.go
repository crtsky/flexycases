package validate

import (
	"strings"
	"testing"
)

func TestTitle(t *testing.T) {
	if _, err := Title("  "); err == nil {
		t.Fatal("empty title must fail")
	}
	if _, err := Title(strings.Repeat("я", MaxTitle+1)); err == nil {
		t.Fatal("too long title must fail")
	}
	title, err := Title("  Мой кейс  ")
	if err != nil || title != "Мой кейс" {
		t.Fatalf("unexpected title: %q, %v", title, err)
	}
}

func TestBodyAllowsEmpty(t *testing.T) {
	body, err := Body("")
	if err != nil || body != "" {
		t.Fatalf("empty body should be valid, got %q, %v", body, err)
	}
}

func TestExpectedBehaviorLimit(t *testing.T) {
	if _, err := Expected(strings.Repeat("я", MaxExpected+1)); err == nil {
		t.Fatal("too long expected behavior must fail")
	}
	value, err := Expected("  Форма отправлена  ")
	if err != nil || value != "Форма отправлена" {
		t.Fatalf("unexpected expected behavior: %q, %v", value, err)
	}
}

func TestVariablesValidation(t *testing.T) {
	out, err := Variables(nil)
	if err != nil || out == nil || len(out) != 0 {
		t.Fatalf("nil map should become empty map, got %#v, %v", out, err)
	}
	if _, err := Variables(map[string]string{"bad name": "x"}); err == nil {
		t.Fatal("invalid name must fail")
	}
	if _, err := Variables(map[string]string{"good_name": "x"}); err != nil {
		t.Fatalf("valid variable failed: %v", err)
	}
	if _, err := Variables(map[string]string{"long": strings.Repeat("x", MaxVarValue+1)}); err == nil {
		t.Fatal("too long value must fail")
	}
}

func TestCollectionLimits(t *testing.T) {
	if err := Items(MaxItems + 1); err == nil {
		t.Fatal("items limit must fail")
	}
	if err := Entries(MaxItems + 1); err == nil {
		t.Fatal("entries limit must fail")
	}
	if err := Items(MaxItems); err != nil {
		t.Fatalf("limit itself should pass: %v", err)
	}
}
