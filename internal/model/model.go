// Package model contains the domain types shared by the storage layer, the
// HTTP API and the renderer. JSON tags are part of the public API contract.
package model

const (
	// ItemStep marks an ordered entry of a test case that points to a reusable
	// Step node.
	ItemStep = "step"
	// ItemCase marks an ordered entry of a test case that points to another
	// TestCase node. Such an entry behaves like a step while editing the host
	// test case and expands into the nested case when the plan is rendered.
	ItemCase = "case"

	// EntrySuite marks a test plan entry that expands into all cases of a test
	// suite. Suite variables are part of the scope of those cases.
	EntrySuite = "suite"
	// EntryCase marks a direct test case reference in a test plan.
	EntryCase = "case"
)

// StepSummary is the compact step representation embedded into test cases.
type StepSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Body        string `json:"body"`
	Expected    string `json:"expected"`
}

// Step is a reusable atomic unit of a test scenario: an action (Body) and the
// expected behavior (Expected) that should follow. A step is created once and
// may be referenced by any number of test cases.
type Step struct {
	StepSummary
	UsageCount int           `json:"usageCount"`
	Usages     []CaseSummary `json:"usages,omitempty"`
	CreatedAt  string        `json:"createdAt"`
	UpdatedAt  string        `json:"updatedAt"`
}

// CaseSummary is a lightweight test case representation used in lists, nested
// case references and plan entries.
type CaseSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	StepCount   int    `json:"stepCount"`
	NestedCount int    `json:"nestedCount"`
	ItemCount   int    `json:"itemCount"`
	UpdatedAt   string `json:"updatedAt"`
}

// CaseItem is an ordered element of a test case. Exactly one of Step and Case
// is populated; Type tells which one it is.
type CaseItem struct {
	Type  string       `json:"type"`
	RefID string       `json:"refId"`
	Step  *StepSummary `json:"step,omitempty"`
	Case  *CaseSummary `json:"case,omitempty"`
}

// Case is a test case: a named, ordered collection of reusable steps and nested
// test cases. Variables defined on the case override suite and plan variables.
type Case struct {
	ID             string            `json:"id"`
	Title          string            `json:"title"`
	Description    string            `json:"description"`
	Variables      map[string]string `json:"variables"`
	DedupeRepeated bool              `json:"dedupeRepeated"`
	Items          []CaseItem        `json:"items"`
	StepCount      int               `json:"stepCount"`
	NestedCount    int               `json:"nestedCount"`
	ItemCount      int               `json:"itemCount"`
	CreatedAt      string            `json:"createdAt"`
	UpdatedAt      string            `json:"updatedAt"`
}

// SuiteSummary is a compact test suite representation used in lists and plan
// entries.
type SuiteSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	CaseCount   int    `json:"caseCount"`
	PlanCount   int    `json:"planCount"`
	UpdatedAt   string `json:"updatedAt"`
}

// Suite groups test cases and owns a variable scope. Its variables have lower
// priority than test case variables and higher priority than plan variables.
type Suite struct {
	ID          string            `json:"id"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	Cases       []CaseSummary     `json:"cases"`
	CaseCount   int               `json:"caseCount"`
	CreatedAt   string            `json:"createdAt"`
	UpdatedAt   string            `json:"updatedAt"`
}

// PlanEntry is one ordered item of a test plan. An entry references either a
// test suite or a single test case.
type PlanEntry struct {
	Type  string        `json:"type"`
	RefID string        `json:"refId"`
	Suite *SuiteSummary `json:"suite,omitempty"`
	Case  *CaseSummary  `json:"case,omitempty"`
}

// PlanSummary is a compact test plan representation for lists.
type PlanSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	EntryCount  int    `json:"entryCount"`
	CaseCount   int    `json:"caseCount"`
	UpdatedAt   string `json:"updatedAt"`
}

// Plan is an ordered collection of suites and test cases plus its own variable
// scope. Plan variables have the lowest priority.
type Plan struct {
	ID          string            `json:"id"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	Entries     []PlanEntry       `json:"entries"`
	EntryCount  int               `json:"entryCount"`
	CaseCount   int               `json:"caseCount"`
	CreatedAt   string            `json:"createdAt"`
	UpdatedAt   string            `json:"updatedAt"`
}

// Stats contains dashboard counters.
type Stats struct {
	Steps  int `json:"steps"`
	Cases  int `json:"cases"`
	Suites int `json:"suites"`
	Plans  int `json:"plans"`
}

// SearchResult groups fuzzy search hits by entity type. Each collection is
// already sorted by relevance.
type SearchResult struct {
	Steps  []Step         `json:"steps"`
	Cases  []CaseSummary  `json:"cases"`
	Suites []SuiteSummary `json:"suites"`
	Plans  []PlanSummary  `json:"plans"`
}

// RenderedStep is a step expanded for a particular plan scope. RenderedTitle,
// RenderedBody and RenderedExpected have {{variables}} substituted.
// MissingVariables lists placeholders that could not be resolved.
type RenderedStep struct {
	ID               string   `json:"id"`
	Title            string   `json:"title"`
	Body             string   `json:"body"`
	Expected         string   `json:"expected"`
	RenderedTitle    string   `json:"renderedTitle"`
	RenderedBody     string   `json:"renderedBody"`
	RenderedExpected string   `json:"renderedExpected"`
	MissingVariables []string `json:"missingVariables,omitempty"`
	CyclicVariables  []string `json:"cyclicVariables,omitempty"`
}

// RenderedSuiteRef is the compact suite label shown on a top-level case in a
// document-style plan preview.
type RenderedSuiteRef struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// RenderedItem is a rendered step or a recursively rendered nested test case.
type RenderedItem struct {
	Type string        `json:"type"`
	Step *RenderedStep `json:"step,omitempty"`
	Case *RenderedCase `json:"case,omitempty"`
}

// RenderedCase is a test case expanded in a concrete execution context. Scope
// shows the merged variable values (plan, suite and case chain) that were
// visible while rendering this case.
type RenderedCase struct {
	ID               string                `json:"id"`
	Title            string                `json:"title"`
	Description      string                `json:"description"`
	Scope            map[string]string     `json:"scope"`
	DisplayScope     map[string]string     `json:"displayScope"`
	Suite            *RenderedSuiteRef     `json:"suite,omitempty"`
	EntryIndex       *int                  `json:"entryIndex,omitempty"`
	SetVariables     []RenderedSetVariable `json:"setVariables,omitempty"`
	Items            []RenderedItem        `json:"items"`
	MissingVariables []string              `json:"missingVariables,omitempty"`
	CyclicVariables  []string              `json:"cyclicVariables,omitempty"`
}

// RenderedPlan is the response of the plan expansion endpoint. Cases are in
// execution order; nested cases stay nested so the UI can show the hierarchy.
type RenderedPlan struct {
	Plan             PlanRef        `json:"plan"`
	Cases            []RenderedCase `json:"cases"`
	MissingVariables []string       `json:"missingVariables,omitempty"`
	CyclicVariables  []string       `json:"cyclicVariables,omitempty"`
}

// RenderedSetVariable describes an effective variable whose value comes from a
// named value set. The plan shows one case with the first value substituted;
// Values lists every possible value for the variable block.
type RenderedSetVariable struct {
	Name     string   `json:"name"`
	SetID    string   `json:"setId"`
	SetTitle string   `json:"setTitle"`
	Values   []string `json:"values"`
	Selected string   `json:"selected,omitempty"`
}

// ValueSet is a reusable named list of variable values. Scope variables can
// point to it with {{@set:<id>}}; the plan lists all values once.
type ValueSet struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Values      []string `json:"values"`
	CreatedAt   string   `json:"createdAt"`
	UpdatedAt   string   `json:"updatedAt"`
}

// RenderedSuite is the response of the suite expansion endpoint. Cases are in
// suite order and already include the suite's variable scope.
type RenderedSuite struct {
	Suite            RenderedSuiteRef `json:"suite"`
	Cases            []RenderedCase   `json:"cases"`
	MissingVariables []string         `json:"missingVariables,omitempty"`
	CyclicVariables  []string         `json:"cyclicVariables,omitempty"`
}

// PlanRef is the header of a rendered plan.
type PlanRef struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}
