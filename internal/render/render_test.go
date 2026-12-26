package render

import (
	"context"
	"strings"
	"testing"

	"flexycases/internal/model"
)

type fakeSource struct {
	plans     map[string]*model.Plan
	cases     map[string]*model.Case
	suites    map[string]*model.Suite
	valueSets map[string]*model.ValueSet
}

func (f *fakeSource) GetPlan(_ context.Context, id string) (*model.Plan, error) {
	return f.plans[id], nil
}
func (f *fakeSource) GetCase(_ context.Context, id string) (*model.Case, error) {
	return f.cases[id], nil
}
func (f *fakeSource) GetSuite(_ context.Context, id string) (*model.Suite, error) {
	return f.suites[id], nil
}
func (f *fakeSource) ListValueSets(_ context.Context, _ string) ([]model.ValueSet, error) {
	out := make([]model.ValueSet, 0, len(f.valueSets))
	for _, item := range f.valueSets {
		out = append(out, *item)
	}
	return out, nil
}

func summary(id, title string) model.CaseSummary {
	return model.CaseSummary{ID: id, Title: title, ItemCount: 1}
}

func stepSummary(id, title, body, expected string) *model.StepSummary {
	return &model.StepSummary{ID: id, Title: title, Body: body, Expected: expected}
}

func TestRenderPlanVariablePrecedence(t *testing.T) {
	source := &fakeSource{
		plans: map[string]*model.Plan{
			"plan": {
				ID: "plan", Title: "Регресс",
				Variables: map[string]string{"env": "plan", "shared": "plan", "planOnly": "P"},
				Entries: []model.PlanEntry{
					{Type: model.EntrySuite, RefID: "suite"},
					{Type: model.EntryCase, RefID: "caseC"},
				},
			},
		},
		suites: map[string]*model.Suite{
			"suite": {
				ID: "suite", Title: "Smoke",
				Variables: map[string]string{"env": "suite", "suiteOnly": "S"},
				Cases:     []model.CaseSummary{summary("caseA", "A")},
			},
		},
		cases: map[string]*model.Case{
			"caseA": {
				ID: "caseA", Title: "Case A",
				Variables: map[string]string{"env": "caseA", "shared": "A"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "step1", Step: stepSummary("step1", "Open {{env}}", "{{shared}} {{suiteOnly}} {{planOnly}} {{missing}}", "Ожидается {{env}} и {{shared}}")},
					{Type: model.ItemCase, RefID: "caseB"},
				},
			},
			"caseB": {
				ID: "caseB", Title: "Case B",
				Variables: map[string]string{"shared": "B"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "step2", Step: stepSummary("step2", "Nested", "{{env}} {{shared}}", "Ожидается {{env}} и {{shared}}")},
				},
			},
			"caseC": {
				ID: "caseC", Title: "Case C",
				Variables: map[string]string{"env": "caseC"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "step3", Step: stepSummary("step3", "Direct", "{{env}} {{shared}} {{planOnly}}", "Ожидается {{env}} и {{planOnly}}")},
				},
			},
		},
	}
	rendered, err := New(source).RenderPlan(context.Background(), "plan")
	if err != nil {
		t.Fatalf("RenderPlan: %v", err)
	}
	if len(rendered.Cases) != 2 {
		t.Fatalf("expected 2 top-level cases, got %d", len(rendered.Cases))
	}
	first := rendered.Cases[0]
	if first.ID != "caseA" || first.Suite == nil || first.Suite.Title != "Smoke" {
		t.Fatalf("unexpected first case: %#v", first)
	}
	if first.EntryIndex == nil || *first.EntryIndex != 0 {
		t.Fatalf("first case should belong to plan entry 0, got %v", first.EntryIndex)
	}
	if first.Items[0].Step.RenderedTitle != "Open caseA" {
		t.Fatalf("title not resolved: %q", first.Items[0].Step.RenderedTitle)
	}
	if first.Items[0].Step.RenderedBody != "A S P {{missing}}" {
		t.Fatalf("precedence wrong: %q", first.Items[0].Step.RenderedBody)
	}
	if first.Items[0].Step.RenderedExpected != "Ожидается caseA и A" {
		t.Fatalf("expected behavior not resolved: %q", first.Items[0].Step.RenderedExpected)
	}
	if len(first.Items[0].Step.MissingVariables) != 1 || first.Items[0].Step.MissingVariables[0] != "missing" {
		t.Fatalf("missing list wrong: %v", first.Items[0].Step.MissingVariables)
	}
	nested := first.Items[1].Case
	if nested == nil || nested.Scope["shared"] != "B" || nested.Scope["env"] != "caseA" {
		t.Fatalf("nested scope wrong: %#v", nested.Scope)
	}
	if nested.Items[0].Step.RenderedBody != "caseA B" {
		t.Fatalf("nested body wrong: %q", nested.Items[0].Step.RenderedBody)
	}
	if nested.Items[0].Step.RenderedExpected != "Ожидается caseA и B" {
		t.Fatalf("nested expected behavior wrong: %q", nested.Items[0].Step.RenderedExpected)
	}
	if nested.Suite != nil {
		t.Fatal("nested case must not repeat suite label")
	}
	if nested.EntryIndex != nil {
		t.Fatalf("nested case must not carry a top-level entry index, got %v", *nested.EntryIndex)
	}

	second := rendered.Cases[1]
	if second.ID != "caseC" || second.Suite != nil {
		t.Fatalf("unexpected direct case: %#v", second)
	}
	if second.EntryIndex == nil || *second.EntryIndex != 1 {
		t.Fatalf("direct case should belong to plan entry 1, got %v", second.EntryIndex)
	}
	if second.Items[0].Step.RenderedBody != "caseC plan P" {
		t.Fatalf("direct case must not see suite/caseA variables: %q", second.Items[0].Step.RenderedBody)
	}
	if second.Items[0].Step.RenderedExpected != "Ожидается caseC и P" {
		t.Fatalf("direct expected behavior wrong: %q", second.Items[0].Step.RenderedExpected)
	}
	if len(rendered.MissingVariables) != 1 || rendered.MissingVariables[0] != "missing" {
		t.Fatalf("plan missing list wrong: %v", rendered.MissingVariables)
	}
}

func TestRenderPlanDetectsCycle(t *testing.T) {
	source := &fakeSource{
		plans: map[string]*model.Plan{"plan": {ID: "plan", Entries: []model.PlanEntry{{Type: model.EntryCase, RefID: "a"}}}},
		cases: map[string]*model.Case{
			"a": {ID: "a", Items: []model.CaseItem{{Type: model.ItemCase, RefID: "b"}}},
			"b": {ID: "b", Items: []model.CaseItem{{Type: model.ItemCase, RefID: "a"}}},
		},
	}
	_, err := New(source).RenderPlan(context.Background(), "plan")
	if err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("expected cycle error, got %v", err)
	}
}

func TestRenderCaseAndSuiteUseLocalScopes(t *testing.T) {
	source := &fakeSource{
		suites: map[string]*model.Suite{
			"suite": {
				ID: "suite", Title: "Smoke",
				Variables: map[string]string{"env": "suite", "suiteOnly": "S"},
				Cases:     []model.CaseSummary{summary("parent", "Parent")},
			},
		},
		cases: map[string]*model.Case{
			"parent": {
				ID: "parent", Title: "Parent",
				Variables: map[string]string{"env": "parent", "parentOnly": "P"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "s1", Step: stepSummary("s1", "{{env}}", "{{env}} {{suiteOnly}} {{parentOnly}} {{missing}}", "Ожидается {{env}}")},
					{Type: model.ItemCase, RefID: "child"},
				},
			},
			"child": {
				ID: "child", Title: "Child",
				Variables: map[string]string{"childOnly": "C"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "s2", Step: stepSummary("s2", "{{env}}", "{{env}} {{suiteOnly}} {{parentOnly}} {{childOnly}}", "Ожидается {{childOnly}}")},
				},
			},
		},
	}
	suiteRendered, err := New(source).RenderSuite(context.Background(), "suite")
	if err != nil {
		t.Fatalf("RenderSuite: %v", err)
	}
	if suiteRendered.Suite.ID != "suite" || len(suiteRendered.Cases) != 1 {
		t.Fatalf("unexpected suite document: %#v", suiteRendered)
	}
	parent := suiteRendered.Cases[0]
	if parent.Scope["env"] != "parent" || parent.Scope["suiteOnly"] != "S" || parent.Scope["parentOnly"] != "P" {
		t.Fatalf("suite scope wrong: %#v", parent.Scope)
	}
	if parent.Items[0].Step.RenderedBody != "parent S P {{missing}}" {
		t.Fatalf("suite case body wrong: %q", parent.Items[0].Step.RenderedBody)
	}
	child := parent.Items[1].Case
	if child == nil || child.Scope["env"] != "parent" || child.Scope["suiteOnly"] != "S" || child.Scope["childOnly"] != "C" {
		t.Fatalf("nested suite scope wrong: %#v", child)
	}
	if len(suiteRendered.MissingVariables) != 1 || suiteRendered.MissingVariables[0] != "missing" {
		t.Fatalf("suite missing list wrong: %v", suiteRendered.MissingVariables)
	}

	caseRendered, err := New(source).RenderCase(context.Background(), "parent")
	if err != nil {
		t.Fatalf("RenderCase: %v", err)
	}
	if caseRendered.Scope["env"] != "parent" || caseRendered.Scope["parentOnly"] != "P" {
		t.Fatalf("case scope wrong: %#v", caseRendered.Scope)
	}
	if _, hasSuiteScope := caseRendered.Scope["suiteOnly"]; hasSuiteScope {
		t.Fatalf("standalone case must not see suite variables: %#v", caseRendered.Scope)
	}
	if caseRendered.Items[0].Step.RenderedBody != "parent {{suiteOnly}} P {{missing}}" {
		t.Fatalf("standalone case body wrong: %q", caseRendered.Items[0].Step.RenderedBody)
	}
	nested := caseRendered.Items[1].Case
	if nested == nil || nested.Scope["env"] != "parent" || nested.Scope["childOnly"] != "C" {
		t.Fatalf("standalone nested scope wrong: %#v", nested)
	}
}

func TestRenderPlanListsValueSets(t *testing.T) {
	source := &fakeSource{
		plans: map[string]*model.Plan{
			"plan": {ID: "plan", Entries: []model.PlanEntry{{Type: model.EntryCase, RefID: "case"}}},
		},
		cases: map[string]*model.Case{
			"case": {
				ID: "case", Title: "Case",
				Variables: map[string]string{"role": "{{@set:roles}}", "email": "{{@set:emails}}"},
				Items: []model.CaseItem{
					{Type: model.ItemStep, RefID: "s", Step: stepSummary("s", "{{role}}", "Login as {{role}} <{{email}}>", "Seen {{role}}")},
					{Type: model.ItemCase, RefID: "child"},
				},
			},
			"child": {
				ID: "child", Title: "Child", Variables: map[string]string{"local": "{{@set:local}}"},
				Items: []model.CaseItem{},
			},
		},
		valueSets: map[string]*model.ValueSet{
			"roles":  {ID: "roles", Title: "Роли", Values: []string{"admin", "user"}},
			"emails": {ID: "emails", Title: "Email", Values: []string{"a@example.test", "b@example.test"}},
			"local":  {ID: "local", Title: "Локальный", Values: []string{"local1", "local2"}},
		},
	}
	rendered, err := New(source).RenderPlan(context.Background(), "plan")
	if err != nil {
		t.Fatalf("RenderPlan: %v", err)
	}
	if len(rendered.Cases) != 1 {
		t.Fatalf("expected one case with a variable list, got %d", len(rendered.Cases))
	}
	item := rendered.Cases[0]
	if item.Scope["role"] != "admin" || item.Scope["email"] != "a@example.test" {
		t.Fatalf("plan should use first set values in text, got %#v", item.Scope)
	}
	if item.Items[0].Step.RenderedBody != "Login as admin <a@example.test>" {
		t.Fatalf("body should use first values: %q", item.Items[0].Step.RenderedBody)
	}
	if item.Items[0].Step.RenderedExpected != "Seen admin" {
		t.Fatalf("expected should use first value: %q", item.Items[0].Step.RenderedExpected)
	}
	if len(item.SetVariables) != 2 {
		t.Fatalf("expected two effective value sets, got %#v", item.SetVariables)
	}
	if len(item.Items) != 2 || item.Items[1].Case == nil {
		t.Fatalf("expected nested case in the rendered tree, got %#v", item.Items)
	}
	child := item.Items[1].Case
	if len(child.SetVariables) != 1 {
		t.Fatalf("nested case should list only its own set variable, got %#v", child.SetVariables)
	}
	if child.DisplayScope["local"] != "local1" {
		t.Fatalf("nested display scope should contain its own variable, got %#v", child.DisplayScope)
	}
	if _, inherited := child.DisplayScope["role"]; inherited {
		t.Fatalf("nested display scope should not repeat parent variables, got %#v", child.DisplayScope)
	}
	if child.Scope["role"] != "admin" || child.Scope["email"] != "a@example.test" {
		t.Fatalf("nested effective scope should keep inherited values, got %#v", child.Scope)
	}
	byName := map[string]model.RenderedSetVariable{}
	for _, entry := range item.SetVariables {
		byName[entry.Name] = entry
	}
	role := byName["role"]
	if role.SetTitle != "Роли" || role.Selected != "admin" || len(role.Values) != 2 || role.Values[1] != "user" {
		t.Fatalf("role set metadata wrong: %#v", role)
	}
	email := byName["email"]
	if email.SetTitle != "Email" || email.Selected != "a@example.test" || len(email.Values) != 2 {
		t.Fatalf("email set metadata wrong: %#v", email)
	}

	first, err := New(source).RenderCase(context.Background(), "case")
	if err != nil {
		t.Fatalf("RenderCase: %v", err)
	}
	if len(first.SetVariables) != 2 {
		t.Fatalf("single case should expose value sets, got %#v", first.SetVariables)
	}
}

func TestRenderCaseKeepsRepeatedNestedReferences(t *testing.T) {
	source := &fakeSource{
		cases: map[string]*model.Case{
			"A": {
				ID: "A", Title: "A",
				Items: []model.CaseItem{{Type: model.ItemCase, RefID: "B"}, {Type: model.ItemCase, RefID: "C"}},
			},
			"B": {
				ID: "B", Title: "B",
				Items: []model.CaseItem{
					{Type: model.ItemCase, RefID: "D"},
					{Type: model.ItemStep, RefID: "stepB", Step: stepSummary("stepB", "B step", "body", "expected")},
					{Type: model.ItemStep, RefID: "stepShared", Step: stepSummary("stepShared", "Shared", "body", "expected")},
				},
			},
			"C": {
				ID: "C", Title: "C",
				Items: []model.CaseItem{
					{Type: model.ItemCase, RefID: "D"},
					{Type: model.ItemStep, RefID: "stepC", Step: stepSummary("stepC", "C step", "body", "expected")},
					{Type: model.ItemStep, RefID: "stepShared", Step: stepSummary("stepShared", "Shared", "body", "expected")},
				},
			},
			"D": {
				ID: "D", Title: "D",
				Items: []model.CaseItem{{Type: model.ItemStep, RefID: "stepD", Step: stepSummary("stepD", "D step", "body", "expected")}},
			},
		},
		valueSets: map[string]*model.ValueSet{},
	}
	rendered, err := New(source).RenderCase(context.Background(), "A")
	if err != nil {
		t.Fatalf("RenderCase: %v", err)
	}
	if len(rendered.Items) != 2 || rendered.Items[0].Case == nil || rendered.Items[1].Case == nil {
		t.Fatalf("expected two nested cases, got %#v", rendered.Items)
	}
	first, second := rendered.Items[0].Case, rendered.Items[1].Case
	if first.Title != "B" || second.Title != "C" {
		t.Fatalf("unexpected branch order: %s, %s", first.Title, second.Title)
	}
	if len(first.Items) != 3 || first.Items[0].Case == nil || first.Items[0].Case.Title != "D" {
		t.Fatalf("first branch should contain D first, got %#v", first.Items)
	}
	if len(second.Items) != 3 || second.Items[0].Case == nil || second.Items[0].Case.Title != "D" {
		t.Fatalf("second branch should keep its own D occurrence, got %#v", second.Items)
	}
	if second.Items[1].Step == nil || second.Items[1].Step.ID != "stepC" {
		t.Fatalf("second branch should keep its unique step, got %#v", second.Items)
	}
	for _, items := range [][]model.RenderedItem{first.Items, second.Items} {
		found := false
		for _, item := range items {
			if item.Step != nil && item.Step.ID == "stepShared" {
				found = true
			}
		}
		if !found {
			t.Fatalf("shared step should be rendered in each branch, got %#v", items)
		}
	}
}

func TestRenderCaseDeduplicatesRepeatedNestedReferencesWhenEnabled(t *testing.T) {
	source := &fakeSource{
		cases: map[string]*model.Case{
			"A": {
				ID: "A", Title: "A", DedupeRepeated: true,
				Items: []model.CaseItem{{Type: model.ItemCase, RefID: "B"}, {Type: model.ItemCase, RefID: "C"}},
			},
			"B": {
				ID: "B", Title: "B",
				Items: []model.CaseItem{
					{Type: model.ItemCase, RefID: "D"},
					{Type: model.ItemStep, RefID: "stepB", Step: stepSummary("stepB", "B step", "body", "expected")},
					{Type: model.ItemStep, RefID: "stepShared", Step: stepSummary("stepShared", "Shared", "body", "expected")},
				},
			},
			"C": {
				ID: "C", Title: "C",
				Items: []model.CaseItem{
					{Type: model.ItemCase, RefID: "D"},
					{Type: model.ItemStep, RefID: "stepC", Step: stepSummary("stepC", "C step", "body", "expected")},
					{Type: model.ItemStep, RefID: "stepShared", Step: stepSummary("stepShared", "Shared", "body", "expected")},
				},
			},
			"D": {
				ID: "D", Title: "D",
				Items: []model.CaseItem{{Type: model.ItemStep, RefID: "stepD", Step: stepSummary("stepD", "D step", "body", "expected")}},
			},
		},
		valueSets: map[string]*model.ValueSet{},
	}
	rendered, err := New(source).RenderCase(context.Background(), "A")
	if err != nil {
		t.Fatalf("RenderCase: %v", err)
	}
	if len(rendered.Items) != 2 || rendered.Items[0].Case == nil || rendered.Items[1].Case == nil {
		t.Fatalf("expected two nested cases, got %#v", rendered.Items)
	}
	first, second := rendered.Items[0].Case, rendered.Items[1].Case
	if len(first.Items) != 3 || first.Items[0].Case == nil || first.Items[0].Case.Title != "D" {
		t.Fatalf("first branch should keep D, stepB and stepShared, got %#v", first.Items)
	}
	if len(second.Items) != 1 || second.Items[0].Step == nil || second.Items[0].Step.ID != "stepC" {
		t.Fatalf("second branch should only keep its unique step, got %#v", second.Items)
	}
}
