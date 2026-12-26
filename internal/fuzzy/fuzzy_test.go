package fuzzy

import "testing"

func TestScoreOrdering(t *testing.T) {
	exact, ok := Score("login", "login")
	if !ok {
		t.Fatal("exact match should match")
	}
	prefix, ok := Score("login", "login page")
	if !ok {
		t.Fatal("prefix match should match")
	}
	substring, ok := Score("login", "open login page")
	if !ok {
		t.Fatal("substring match should match")
	}
	subsequence, ok := Score("lp", "login page")
	if !ok {
		t.Fatal("subsequence should match")
	}
	if !(exact > prefix && prefix > substring && substring > subsequence) {
		t.Fatalf("unexpected ordering: exact=%d prefix=%d substring=%d subsequence=%d", exact, prefix, substring, subsequence)
	}
}

func TestScoreCaseInsensitiveAndCyrillic(t *testing.T) {
	if _, ok := Score("ВХОД", "вход в систему"); !ok {
		t.Fatal("case-insensitive Cyrillic prefix should match")
	}
	if _, ok := Score("zzz", "login page"); ok {
		t.Fatal("unrelated query should not match")
	}
}

func TestScoreMatchesIDLikeStrings(t *testing.T) {
	if _, ok := Score("a1b2", "550e8400-a1b2-4c00-9000-000000000000"); !ok {
		t.Fatal("substring of an ID should match")
	}
}
