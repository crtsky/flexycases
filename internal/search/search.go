// Package search ranks domain objects for the quick switcher and list filters.
// The library is intentionally small, so ranking happens in memory after the
// graph store returns the entity collection. Moving this logic into Neo4j full
// text indexes is possible later without changing the API.
package search

import (
	"sort"

	"flexycases/internal/fuzzy"
	"flexycases/internal/model"
)

// Steps filters and ranks steps. It searches title, ID, description and body.
func Steps(query string, items []model.Step) []model.Step {
	if query == "" {
		return items
	}
	scored := make([]scoredStep, 0, len(items))
	for _, item := range items {
		if score, ok := stepScore(query, item); ok {
			scored = append(scored, scoredStep{item: item, score: score})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].item.UpdatedAt > scored[j].item.UpdatedAt
	})
	out := make([]model.Step, len(scored))
	for i, s := range scored {
		out[i] = s.item
	}
	return out
}

// Cases filters and ranks test cases by title, ID and description.
func Cases(query string, items []model.CaseSummary) []model.CaseSummary {
	if query == "" {
		return items
	}
	scored := make([]scoredCase, 0, len(items))
	for _, item := range items {
		if score, ok := caseScore(query, item); ok {
			scored = append(scored, scoredCase{item: item, score: score})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].item.UpdatedAt > scored[j].item.UpdatedAt
	})
	out := make([]model.CaseSummary, len(scored))
	for i, s := range scored {
		out[i] = s.item
	}
	return out
}

// Suites filters and ranks suites by title, ID and description.
func Suites(query string, items []model.SuiteSummary) []model.SuiteSummary {
	if query == "" {
		return items
	}
	scored := make([]scoredSuite, 0, len(items))
	for _, item := range items {
		if score, ok := suiteScore(query, item); ok {
			scored = append(scored, scoredSuite{item: item, score: score})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].item.UpdatedAt > scored[j].item.UpdatedAt
	})
	out := make([]model.SuiteSummary, len(scored))
	for i, s := range scored {
		out[i] = s.item
	}
	return out
}

// Plans filters and ranks test plans by title, ID and description.
func Plans(query string, items []model.PlanSummary) []model.PlanSummary {
	if query == "" {
		return items
	}
	scored := make([]scoredPlan, 0, len(items))
	for _, item := range items {
		if score, ok := planScore(query, item); ok {
			scored = append(scored, scoredPlan{item: item, score: score})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].item.UpdatedAt > scored[j].item.UpdatedAt
	})
	out := make([]model.PlanSummary, len(scored))
	for i, s := range scored {
		out[i] = s.item
	}
	return out
}

func stepScore(query string, s model.Step) (int, bool) {
	score, ok := fuzzy.Score(query, s.Title)
	if !ok {
		score = 0
	}
	if idScore, idOK := fuzzy.Score(query, s.ID); idOK {
		// IDs are useful for power users but titles should usually win.
		score = max(score, idScore-500)
		ok = true
	}
	if bodyScore, bodyOK := fuzzy.Score(query, s.Body); bodyOK {
		score = max(score, bodyScore/3)
		ok = true
	}
	if expectedScore, expectedOK := fuzzy.Score(query, s.Expected); expectedOK {
		score = max(score, expectedScore/3)
		ok = true
	}
	if descScore, descOK := fuzzy.Score(query, s.Description); descOK {
		score = max(score, descScore/4)
		ok = true
	}
	return score, ok
}

func caseScore(query string, c model.CaseSummary) (int, bool) {
	score, ok := fuzzy.Score(query, c.Title)
	if idScore, idOK := fuzzy.Score(query, c.ID); idOK {
		score = max(score, idScore-500)
		ok = true
	}
	if descScore, descOK := fuzzy.Score(query, c.Description); descOK {
		score = max(score, descScore/3)
		ok = true
	}
	return score, ok
}

func suiteScore(query string, s model.SuiteSummary) (int, bool) {
	score, ok := fuzzy.Score(query, s.Title)
	if idScore, idOK := fuzzy.Score(query, s.ID); idOK {
		score = max(score, idScore-500)
		ok = true
	}
	if descScore, descOK := fuzzy.Score(query, s.Description); descOK {
		score = max(score, descScore/3)
		ok = true
	}
	return score, ok
}

func planScore(query string, p model.PlanSummary) (int, bool) {
	score, ok := fuzzy.Score(query, p.Title)
	if idScore, idOK := fuzzy.Score(query, p.ID); idOK {
		score = max(score, idScore-500)
		ok = true
	}
	if descScore, descOK := fuzzy.Score(query, p.Description); descOK {
		score = max(score, descScore/3)
		ok = true
	}
	return score, ok
}

type scoredStep struct {
	item  model.Step
	score int
}
type scoredCase struct {
	item  model.CaseSummary
	score int
}
type scoredSuite struct {
	item  model.SuiteSummary
	score int
}
type scoredPlan struct {
	item  model.PlanSummary
	score int
}
