// Package variables implements the {{variable}} syntax used by step bodies.
//
// Variables are inherited through scopes. Callers pass scopes from the
// lowest-priority scope to the highest-priority one:
//
//	plan -> suite -> outer test cases -> nested test case
//
// A later scope overrides a value from an earlier scope.
package variables

import (
	"regexp"
	"strings"
)

// NamePattern validates variable names. Names may contain Unicode letters,
// digits, underscores, dots and dashes, and cannot start with a digit.
var NamePattern = regexp.MustCompile(`^[\p{L}_][\p{L}\p{N}_.-]*$`)

// PlaceholderPattern finds {{variable}} occurrences and tolerates optional
// spaces inside the braces.
var PlaceholderPattern = regexp.MustCompile(`\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}`)

// ValidName reports whether name can be used as a variable key.
func ValidName(name string) bool {
	return len([]rune(name)) <= 100 && NamePattern.MatchString(name)
}

// Extract returns unique variable names in the order they first appear in text.
func Extract(text string) []string {
	matches := PlaceholderPattern.FindAllStringSubmatch(text, -1)
	seen := make(map[string]struct{}, len(matches))
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		name := m[1]
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	return out
}

// Result is the outcome of resolving a template. Missing contains placeholders
// with no value in any scope; Cycles contains variables that recursively refer
// to themselves. Both lists are deduplicated and ordered by first occurrence.
type Result struct {
	Text    string
	Missing []string
	Cycles  []string
}

// Merge combines scopes from lowest to highest priority.
func Merge(scopes ...map[string]string) map[string]string {
	merged := make(map[string]string)
	for _, scope := range scopes {
		for name, value := range scope {
			merged[name] = value
		}
	}
	return merged
}

// Resolve substitutes variables in text. Unknown and cyclic placeholders are
// kept in the output as {{name}} so mistakes stay visible in a test plan.
func Resolve(text string, scopes ...map[string]string) Result {
	r := resolver{
		values:   Merge(scopes...),
		seenMiss: make(map[string]struct{}),
		seenCyc:  make(map[string]struct{}),
	}
	out := r.resolveText(text, make(map[string]bool))
	return Result{Text: out, Missing: r.missing, Cycles: r.cycles}
}

type resolver struct {
	values   map[string]string
	missing  []string
	cycles   []string
	seenMiss map[string]struct{}
	seenCyc  map[string]struct{}
}

func (r *resolver) resolveText(text string, stack map[string]bool) string {
	return PlaceholderPattern.ReplaceAllStringFunc(text, func(match string) string {
		sub := PlaceholderPattern.FindStringSubmatch(match)
		if len(sub) != 2 {
			return match
		}
		return r.resolveName(sub[1], stack)
	})
}

func (r *resolver) resolveName(name string, stack map[string]bool) string {
	value, ok := r.values[name]
	if !ok {
		r.recordMissing(name)
		return "{{" + name + "}}"
	}
	if stack[name] {
		r.recordCycle(name)
		return "{{" + name + "}}"
	}
	stack[name] = true
	resolved := r.resolveText(value, stack)
	delete(stack, name)
	return resolved
}

func (r *resolver) recordMissing(name string) {
	if _, ok := r.seenMiss[name]; ok {
		return
	}
	r.seenMiss[name] = struct{}{}
	r.missing = append(r.missing, name)
}

func (r *resolver) recordCycle(name string) {
	if _, ok := r.seenCyc[name]; ok {
		return
	}
	r.seenCyc[name] = struct{}{}
	r.cycles = append(r.cycles, name)
}

// MissingText formats placeholders for a compact UI hint.
func MissingText(names []string) string {
	if len(names) == 0 {
		return ""
	}
	parts := make([]string, 0, len(names))
	for _, name := range names {
		parts = append(parts, "{{"+name+"}}")
	}
	return strings.Join(parts, ", ")
}
