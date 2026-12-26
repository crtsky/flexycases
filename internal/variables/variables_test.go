package variables

import (
	"reflect"
	"testing"
)

func TestResolvePrecedence(t *testing.T) {
	result := Resolve(
		"{{env}} / {{suiteOnly}} / {{planOnly}}",
		map[string]string{"env": "plan", "planOnly": "plan", "suiteOnly": "plan"},
		map[string]string{"env": "suite", "suiteOnly": "suite"},
		map[string]string{"env": "case"},
	)
	if result.Text != "case / suite / plan" {
		t.Fatalf("unexpected result: %q", result.Text)
	}
	if len(result.Missing) != 0 || len(result.Cycles) != 0 {
		t.Fatalf("unexpected issues: missing=%v cycles=%v", result.Missing, result.Cycles)
	}
}

func TestResolveRecursiveAndMissing(t *testing.T) {
	result := Resolve("{{url}}/login?next={{next}}&x={{absent}}", map[string]string{
		"url":  "https://{{host}}",
		"host": "example.test",
		"next": "{{url}}",
	})
	if result.Text != "https://example.test/login?next=https://example.test&x={{absent}}" {
		t.Fatalf("unexpected result: %q", result.Text)
	}
	if !reflect.DeepEqual(result.Missing, []string{"absent"}) {
		t.Fatalf("unexpected missing list: %v", result.Missing)
	}
}

func TestResolveCycle(t *testing.T) {
	result := Resolve("{{a}}", map[string]string{"a": "{{b}}", "b": "{{a}}"})
	if len(result.Cycles) == 0 {
		t.Fatalf("expected a cycle, got text=%q", result.Text)
	}
	if result.Text != "{{a}}" {
		t.Fatalf("cycle placeholder should stay visible, got %q", result.Text)
	}
}

func TestResolveKeepsUnknownPlaceholder(t *testing.T) {
	result := Resolve("hello {{user}}", nil)
	if result.Text != "hello {{user}}" {
		t.Fatalf("unknown placeholder changed: %q", result.Text)
	}
	if !reflect.DeepEqual(result.Missing, []string{"user"}) {
		t.Fatalf("missing=%v", result.Missing)
	}
}

func TestValidName(t *testing.T) {
	for _, name := range []string{"login", "user.name", "base_url", "логин", "a-b"} {
		if !ValidName(name) {
			t.Errorf("%q should be valid", name)
		}
	}
	for _, name := range []string{"", "1login", "a b", "{{x}}"} {
		if ValidName(name) {
			t.Errorf("%q should be invalid", name)
		}
	}
}

func TestExtract(t *testing.T) {
	got := Extract("{{b}} then {{ a }} and {{b}}")
	want := []string{"b", "a"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
}
