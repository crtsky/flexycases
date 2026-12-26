// Package fuzzy implements a small, dependency-free fuzzy matcher that is used
// by the Obsidian-like quick switcher and by list/search endpoints.
package fuzzy

import (
	"strings"
	"unicode"
)

// Score returns a relevance score for text and query and whether the query
// matched at all. An empty query matches everything with score 0.
//
// Matching is case-insensitive. Exact and prefix/substring matches receive a
// much higher score than subsequence matches. Subsequence matches reward
// consecutive characters and matches at word boundaries, which makes short
// queries such as "lg" find "Login page" and "ab" find "ab test".
func Score(query, text string) (int, bool) {
	q := strings.ToLower(strings.TrimSpace(query))
	t := strings.ToLower(text)
	if q == "" {
		return 0, true
	}
	if t == "" {
		return 0, false
	}
	if q == t {
		return 10000 + len(q), true
	}
	if strings.HasPrefix(t, q) {
		return 7000 + len(q)*10, true
	}
	if idx := strings.Index(t, q); idx >= 0 {
		return 5000 + len(q)*10 - min(idx*5, 1000), true
	}
	return subsequenceScore(q, t)
}

// subsequenceScore matches the query characters in order. It deliberately
// accepts gaps, like the Obsidian quick switcher does.
func subsequenceScore(q, t string) (int, bool) {
	query := []rune(q)
	text := []rune(t)
	qi := 0
	lastMatch := -2
	score := 0

	for i, r := range text {
		if qi >= len(query) {
			break
		}
		if r != query[qi] {
			continue
		}
		switch {
		case i == lastMatch+1:
			score += 28
		case i == 0 || isBoundary(text[i-1]):
			score += 20
		default:
			score += 6
		}
		// Prefer matches closer to the beginning of the title.
		score -= min(i, 40) / 4
		lastMatch = i
		qi++
	}
	if qi != len(query) {
		return 0, false
	}
	// Shorter texts are usually more relevant for the same query.
	score += 120 - min(len(text), 80)
	return score, true
}

// isBoundary reports whether r separates words in a typical UI title. Unicode
// punctuation and whitespace are treated as separators.
func isBoundary(r rune) bool {
	return unicode.IsSpace(r) || unicode.IsPunct(r) || r == '_' || r == '-' || r == '/'
}
