// Package render expands a test plan into a readable execution document.
//
// Variable scopes are applied from lowest to highest priority:
//
//	plan -> suite -> outermost case -> ... -> innermost case
//
// Test case variables therefore always win over suite and plan variables, and a
// nested case's own variables win over variables of the case that includes it.
package render

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"flexycases/internal/model"
	"flexycases/internal/store"
	"flexycases/internal/variables"
)

const (
	// MaxDepth protects the server from pathological nesting.
	MaxDepth = 64
	// MaxSteps caps the size of one rendered plan.
	MaxSteps = 10000
)

// Errors returned by the renderer for structurally invalid graphs.
var (
	ErrCycle            = errors.New("cycle detected")
	ErrTooDeep          = errors.New("nesting is too deep")
	ErrTooManySteps     = errors.New("plan has too many steps")
	ErrValueSetNotFound = errors.New("value set not found")
	ErrValueSetEmpty    = errors.New("value set is empty")
)

// Source is the subset of the store needed to expand a plan.
type Source interface {
	GetPlan(ctx context.Context, id string) (*model.Plan, error)
	GetCase(ctx context.Context, id string) (*model.Case, error)
	GetSuite(ctx context.Context, id string) (*model.Suite, error)
	ListValueSets(ctx context.Context, query string) ([]model.ValueSet, error)
}

// Renderer expands plans using a Source. It is stateless and safe to reuse
// across requests.
type Renderer struct {
	source Source
}

// New creates a plan renderer.
func New(source Source) *Renderer {
	return &Renderer{source: source}
}

func (r *Renderer) valueSetMap(ctx context.Context) (map[string]model.ValueSet, error) {
	items, err := r.source.ListValueSets(ctx, "")
	if err != nil {
		return nil, fmt.Errorf("load value sets: %w", err)
	}
	out := make(map[string]model.ValueSet, len(items))
	for _, item := range items {
		out[item.ID] = item
	}
	return out, nil
}

// RenderPlan expands every plan entry into ordered cases. Suite entries expand
// into their cases and expose the suite as a label on each top-level case.
// Variables pointing to value sets use their first value in the text and are
// listed with all values in SetVariables.
func (r *Renderer) RenderPlan(ctx context.Context, planID string) (*model.RenderedPlan, error) {
	plan, err := r.source.GetPlan(ctx, planID)
	if err != nil {
		return nil, fmt.Errorf("load plan: %w", err)
	}
	sets, err := r.valueSetMap(ctx)
	if err != nil {
		return nil, err
	}
	out := &model.RenderedPlan{
		Plan:  model.PlanRef{ID: plan.ID, Title: plan.Title},
		Cases: []model.RenderedCase{},
	}
	state := &renderState{valueSets: sets}
	for entryIndex, entry := range plan.Entries {
		switch entry.Type {
		case model.EntrySuite:
			if err := r.renderSuiteEntry(ctx, plan, entry, entryIndex, state, out); err != nil {
				return nil, err
			}
		case model.EntryCase:
			if err := r.renderCaseEntry(ctx, entry.RefID, []map[string]string{plan.Variables}, nil, entryIndex, state, out); err != nil {
				return nil, err
			}
		}
	}
	collectPlanIssues(out)
	return out, nil
}

// RenderCase expands a single test case with its own variable scope. It is
// used by the case editor to show an embedded case inline. When a value set is
// referenced, the first value is used and all values are exposed in
// SetVariables.
func (r *Renderer) RenderCase(ctx context.Context, caseID string) (*model.RenderedCase, error) {
	sets, err := r.valueSetMap(ctx)
	if err != nil {
		return nil, err
	}
	ids := map[string]struct{}{}
	if err := r.collectCaseSetIDs(ctx, caseID, ids, map[string]bool{}); err != nil {
		return nil, err
	}
	choices, err := firstSetChoices(sortedSetIDs(ids), sets)
	if err != nil {
		return nil, err
	}
	state := &renderState{valueSets: sets, setChoices: choices}
	rendered, _, err := r.renderCase(ctx, caseID, nil, map[string]bool{}, 0, nil, state, nil, false)
	if err != nil {
		return nil, err
	}
	return rendered, nil
}

// RenderSuite expands a suite's cases with the suite variable scope. It is
// used by the suite editor to show a case inline without a plan. Value sets
// use their first value here and expose all values in SetVariables.
func (r *Renderer) RenderSuite(ctx context.Context, suiteID string) (*model.RenderedSuite, error) {
	suite, err := r.source.GetSuite(ctx, suiteID)
	if err != nil {
		return nil, fmt.Errorf("load suite: %w", err)
	}
	sets, err := r.valueSetMap(ctx)
	if err != nil {
		return nil, err
	}
	suiteRef := &model.RenderedSuiteRef{ID: suite.ID, Title: suite.Title}
	out := &model.RenderedSuite{
		Suite: *suiteRef,
		Cases: []model.RenderedCase{},
	}
	state := &renderState{valueSets: sets}
	for _, caseSummary := range suite.Cases {
		ids := setIDsFromScopes([]map[string]string{suite.Variables})
		if err := r.collectCaseSetIDs(ctx, caseSummary.ID, ids, map[string]bool{}); err != nil {
			return nil, err
		}
		choices, err := firstSetChoices(sortedSetIDs(ids), sets)
		if err != nil {
			return nil, err
		}
		state.setChoices = choices
		rendered, _, err := r.renderCase(ctx, caseSummary.ID, []map[string]string{suite.Variables}, map[string]bool{}, 0, suiteRef, state, nil, false)
		if err != nil {
			return nil, err
		}
		out.Cases = append(out.Cases, *rendered)
	}
	for i := range out.Cases {
		out.MissingVariables = union(out.MissingVariables, out.Cases[i].MissingVariables...)
		out.CyclicVariables = union(out.CyclicVariables, out.Cases[i].CyclicVariables...)
	}
	return out, nil
}

func (r *Renderer) renderSuiteEntry(ctx context.Context, plan *model.Plan, entry model.PlanEntry, entryIndex int, state *renderState, out *model.RenderedPlan) error {
	suite, err := r.source.GetSuite(ctx, entry.RefID)
	if err != nil {
		return fmt.Errorf("load suite %s: %w", entry.RefID, err)
	}
	suiteRef := &model.RenderedSuiteRef{ID: suite.ID, Title: suite.Title}
	for _, caseSummary := range suite.Cases {
		if err := r.renderCaseEntry(ctx, caseSummary.ID, []map[string]string{plan.Variables, suite.Variables}, suiteRef, entryIndex, state, out); err != nil {
			return err
		}
	}
	return nil
}

func (r *Renderer) renderCaseEntry(ctx context.Context, caseID string, scopes []map[string]string, suite *model.RenderedSuiteRef, entryIndex int, state *renderState, out *model.RenderedPlan) error {
	ids := setIDsFromScopes(scopes)
	if err := r.collectCaseSetIDs(ctx, caseID, ids, map[string]bool{}); err != nil {
		return err
	}
	choices, err := firstSetChoices(sortedSetIDs(ids), state.valueSets)
	if err != nil {
		return err
	}
	state.setChoices = choices
	rendered, _, err := r.renderCase(ctx, caseID, scopes, map[string]bool{}, 0, suite, state, nil, false)
	if err != nil {
		return err
	}
	index := entryIndex
	rendered.EntryIndex = &index
	out.Cases = append(out.Cases, *rendered)
	return nil
}

type seenRefs struct {
	steps map[string]struct{}
	cases map[string]struct{}
}

func newSeenRefs() *seenRefs {
	return &seenRefs{steps: map[string]struct{}{}, cases: map[string]struct{}{}}
}

func (s *seenRefs) clone() *seenRefs {
	out := newSeenRefs()
	for id := range s.steps {
		out.steps[id] = struct{}{}
	}
	for id := range s.cases {
		out.cases[id] = struct{}{}
	}
	return out
}

func (s *seenRefs) add(other *seenRefs) {
	if other == nil {
		return
	}
	for id := range other.steps {
		s.steps[id] = struct{}{}
	}
	for id := range other.cases {
		s.cases[id] = struct{}{}
	}
}

type renderState struct {
	steps      int
	valueSets  map[string]model.ValueSet
	setChoices map[string]string
}

func (r *Renderer) renderCase(
	ctx context.Context,
	caseID string,
	scopes []map[string]string,
	stack map[string]bool,
	depth int,
	suite *model.RenderedSuiteRef,
	state *renderState,
	inherited *seenRefs,
	parentDedupe bool,
) (*model.RenderedCase, *seenRefs, error) {
	if stack[caseID] {
		return nil, nil, fmt.Errorf("%w: case %s", ErrCycle, caseID)
	}
	if depth > MaxDepth {
		return nil, nil, fmt.Errorf("%w: more than %d levels", ErrTooDeep, MaxDepth)
	}
	stack[caseID] = true
	defer delete(stack, caseID)

	c, err := r.source.GetCase(ctx, caseID)
	if err != nil {
		return nil, nil, fmt.Errorf("load case %s: %w", caseID, err)
	}
	activeDedupe := parentDedupe || c.DedupeRepeated
	if activeDedupe && inherited == nil {
		inherited = newSeenRefs()
	}
	var produced *seenRefs
	branchSeen := inherited
	if activeDedupe {
		produced = newSeenRefs()
		produced.cases[caseID] = struct{}{}
		branchSeen = inherited.clone()
	}

	rawScopes := make([]map[string]string, 0, len(scopes)+1)
	rawScopes = append(rawScopes, scopes...)
	rawScopes = append(rawScopes, c.Variables)
	displayRawScopes := rawScopes
	if depth > 0 {
		displayRawScopes = []map[string]string{c.Variables}
	}
	setVariables := setVariablesForScope(variables.Merge(displayRawScopes...), state.valueSets, state.setChoices)
	if len(state.setChoices) > 0 {
		normalized := make([]map[string]string, len(scopes))
		for i, scope := range scopes {
			normalized[i] = applySetChoices(scope, state.setChoices)
		}
		scopes = normalized
	}
	caseVariables := c.Variables
	if len(state.setChoices) > 0 {
		caseVariables = applySetChoices(caseVariables, state.setChoices)
	}
	childScopes := make([]map[string]string, 0, len(scopes)+1)
	childScopes = append(childScopes, scopes...)
	childScopes = append(childScopes, caseVariables)
	displayScopes := childScopes
	if depth > 0 {
		displayScopes = []map[string]string{caseVariables}
	}

	out := &model.RenderedCase{
		ID:           c.ID,
		Title:        c.Title,
		Description:  c.Description,
		Scope:        variables.Merge(childScopes...),
		DisplayScope: variables.Merge(displayScopes...),
		Suite:        suite,
		SetVariables: setVariables,
		Items:        make([]model.RenderedItem, 0, len(c.Items)),
	}
	for _, item := range c.Items {
		switch item.Type {
		case model.ItemStep:
			if item.Step == nil {
				return nil, nil, fmt.Errorf("case %s contains a step without data", c.ID)
			}
			if activeDedupe {
				if _, seen := inherited.steps[item.RefID]; seen {
					continue
				}
				produced.steps[item.RefID] = struct{}{}
			}
			state.steps++
			if state.steps > MaxSteps {
				return nil, nil, fmt.Errorf("%w: more than %d steps", ErrTooManySteps, MaxSteps)
			}
			titleResult := variables.Resolve(item.Step.Title, childScopes...)
			bodyResult := variables.Resolve(item.Step.Body, childScopes...)
			expectedResult := variables.Resolve(item.Step.Expected, childScopes...)
			renderedStep := &model.RenderedStep{
				ID:               item.Step.ID,
				Title:            item.Step.Title,
				Body:             item.Step.Body,
				Expected:         item.Step.Expected,
				RenderedTitle:    titleResult.Text,
				RenderedBody:     bodyResult.Text,
				RenderedExpected: expectedResult.Text,
				MissingVariables: union(union(titleResult.Missing, bodyResult.Missing...), expectedResult.Missing...),
				CyclicVariables:  union(union(titleResult.Cycles, bodyResult.Cycles...), expectedResult.Cycles...),
			}
			out.MissingVariables = union(out.MissingVariables, renderedStep.MissingVariables...)
			out.CyclicVariables = union(out.CyclicVariables, renderedStep.CyclicVariables...)
			out.Items = append(out.Items, model.RenderedItem{Type: model.ItemStep, Step: renderedStep})
		case model.ItemCase:
			if activeDedupe {
				if _, seen := inherited.cases[item.RefID]; seen && !stack[item.RefID] {
					continue
				}
			}
			nested, childProduced, err := r.renderCase(ctx, item.RefID, rawScopes, stack, depth+1, nil, state, branchSeen, activeDedupe)
			if err != nil {
				return nil, nil, err
			}
			if activeDedupe {
				branchSeen.add(childProduced)
				produced.add(childProduced)
			}
			out.MissingVariables = union(out.MissingVariables, nested.MissingVariables...)
			out.CyclicVariables = union(out.CyclicVariables, nested.CyclicVariables...)
			out.Items = append(out.Items, model.RenderedItem{Type: model.ItemCase, Case: nested})
		}
	}
	return out, produced, nil
}

func (r *Renderer) collectCaseSetIDs(ctx context.Context, caseID string, ids map[string]struct{}, seen map[string]bool) error {
	if seen[caseID] {
		return nil
	}
	seen[caseID] = true
	c, err := r.source.GetCase(ctx, caseID)
	if err != nil {
		return fmt.Errorf("load case %s: %w", caseID, err)
	}
	for _, value := range c.Variables {
		if id, ok := parseSetToken(value); ok {
			ids[id] = struct{}{}
		}
	}
	for _, item := range c.Items {
		if item.Type == model.ItemCase {
			if err := r.collectCaseSetIDs(ctx, item.RefID, ids, seen); err != nil {
				return err
			}
		}
	}
	return nil
}

func setIDsFromScopes(scopes []map[string]string) map[string]struct{} {
	ids := map[string]struct{}{}
	for _, scope := range scopes {
		for _, value := range scope {
			if id, ok := parseSetToken(value); ok {
				ids[id] = struct{}{}
			}
		}
	}
	return ids
}

func sortedSetIDs(ids map[string]struct{}) []string {
	out := make([]string, 0, len(ids))
	for id := range ids {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

func firstSetChoices(ids []string, sets map[string]model.ValueSet) (map[string]string, error) {
	choices := make(map[string]string, len(ids))
	for _, id := range ids {
		set, ok := sets[id]
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrValueSetNotFound, id)
		}
		if len(set.Values) == 0 {
			return nil, fmt.Errorf("%w: %s", ErrValueSetEmpty, id)
		}
		choices[id] = set.Values[0]
	}
	return choices, nil
}

func setVariablesForScope(scope map[string]string, sets map[string]model.ValueSet, choices map[string]string) []model.RenderedSetVariable {
	out := make([]model.RenderedSetVariable, 0)
	for name, value := range scope {
		id, ok := parseSetToken(value)
		if !ok {
			continue
		}
		set, ok := sets[id]
		if !ok {
			continue
		}
		selected := choices[id]
		if selected == "" && len(set.Values) > 0 {
			selected = set.Values[0]
		}
		out = append(out, model.RenderedSetVariable{
			Name:     name,
			SetID:    id,
			SetTitle: set.Title,
			Values:   set.Values,
			Selected: selected,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func parseSetToken(value string) (string, bool) {
	const prefix = "{{@set:"
	const suffix = "}}"
	if !strings.HasPrefix(value, prefix) || !strings.HasSuffix(value, suffix) {
		return "", false
	}
	id := strings.TrimSuffix(strings.TrimPrefix(value, prefix), suffix)
	if id == "" {
		return "", false
	}
	return id, true
}

func applySetChoices(vars map[string]string, choices map[string]string) map[string]string {
	if len(vars) == 0 || len(choices) == 0 {
		return vars
	}
	out := make(map[string]string, len(vars))
	for key, value := range vars {
		if id, ok := parseSetToken(value); ok {
			if selected, found := choices[id]; found {
				out[key] = selected
				continue
			}
		}
		out[key] = value
	}
	return out
}

func collectPlanIssues(plan *model.RenderedPlan) {
	for i := range plan.Cases {
		plan.MissingVariables = union(plan.MissingVariables, plan.Cases[i].MissingVariables...)
		plan.CyclicVariables = union(plan.CyclicVariables, plan.Cases[i].CyclicVariables...)
	}
}

// union appends unique strings in first-seen order.
func union(dst []string, values ...string) []string {
	seen := make(map[string]struct{}, len(dst)+len(values))
	for _, item := range dst {
		seen[item] = struct{}{}
	}
	for _, value := range values {
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		dst = append(dst, value)
	}
	return dst
}

// IsInvalid reports whether a render error represents an invalid graph rather
// than a storage failure.
func IsInvalid(err error) bool {
	return errors.Is(err, ErrCycle) || errors.Is(err, ErrTooDeep) || errors.Is(err, ErrTooManySteps) ||
		errors.Is(err, ErrValueSetNotFound) || errors.Is(err, ErrValueSetEmpty)
}

// IsNotFound reports whether an error means that the plan, case or suite does
// not exist. Handlers use it to return 404 instead of 500.
func IsNotFound(err error) bool {
	return errors.Is(err, store.ErrNotFound)
}
