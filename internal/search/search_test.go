package search

import (
	"testing"

	"flexycases/internal/model"
)

func TestStepTitleOutranksBodyMatch(t *testing.T) {
	items := []model.Step{
		{StepSummary: model.StepSummary{ID: "bbbbbbbb", Title: "Other", Body: "Use login form"}, UpdatedAt: "2026-01-02T00:00:00Z"},
		{StepSummary: model.StepSummary{ID: "aaaaaaaa", Title: "Login form", Body: "Open the page"}, UpdatedAt: "2026-01-01T00:00:00Z"},
	}
	got := Steps("login", items)
	if len(got) != 2 {
		t.Fatalf("expected 2 results, got %d", len(got))
	}
	if got[0].Title != "Login form" {
		t.Fatalf("title match should rank first, got %q", got[0].Title)
	}
}

func TestStepExpectedBehaviorIsSearchable(t *testing.T) {
	items := []model.Step{{StepSummary: model.StepSummary{ID: "cccccccc", Title: "Other", Expected: "Появляется сообщение об ошибке"}}}
	got := Steps("ошибке", items)
	if len(got) != 1 {
		t.Fatalf("expected behavior should be searchable, got %#v", got)
	}
}

func TestSearchByIDPrefix(t *testing.T) {
	items := []model.CaseSummary{
		{ID: "a1b2c3d4-0000", Title: "Alpha"},
		{ID: "ffff0000-1111", Title: "Beta"},
	}
	got := Cases("a1b2", items)
	if len(got) != 1 || got[0].Title != "Alpha" {
		t.Fatalf("unexpected ID search result: %#v", got)
	}
}

func TestEmptyQueryKeepsOrder(t *testing.T) {
	items := []model.SuiteSummary{
		{ID: "one", Title: "One"},
		{ID: "two", Title: "Two"},
	}
	got := Suites("", items)
	if len(got) != 2 || got[0].ID != "one" {
		t.Fatalf("empty query should preserve input order, got %#v", got)
	}
}

func TestNoMatchReturnsEmpty(t *testing.T) {
	items := []model.PlanSummary{{ID: "plan", Title: "Release"}}
	if got := Plans("zzzzzz", items); len(got) != 0 {
		t.Fatalf("expected no results, got %#v", got)
	}
}
