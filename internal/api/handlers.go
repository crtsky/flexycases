package api

import (
	"net/http"
	"strconv"
	"sync"

	"flexycases/internal/model"
	"flexycases/internal/search"
	"flexycases/internal/validate"
)

// ---------- request payloads ----------

type valueSetInput struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Values      []string `json:"values"`
}

type stepInput struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Body        string `json:"body"`
	Expected    string `json:"expected"`
}

type caseItemInput struct {
	Type  string `json:"type"`
	RefID string `json:"refId"`
}

type caseInput struct {
	Title          string            `json:"title"`
	Description    string            `json:"description"`
	Variables      map[string]string `json:"variables"`
	DedupeRepeated bool              `json:"dedupeRepeated"`
	Items          []caseItemInput   `json:"items"`
}

type suiteInput struct {
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	CaseIDs     []string          `json:"caseIds"`
}

type planEntryInput struct {
	Type  string `json:"type"`
	RefID string `json:"refId"`
}

type planInput struct {
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	Entries     []planEntryInput  `json:"entries"`
}

// ---------- value sets ----------

func (s *Server) handleListValueSets(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListValueSets(r.Context(), queryParam(r, "q"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleGetValueSet(w http.ResponseWriter, r *http.Request) {
	item, err := s.store.GetValueSet(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleCreateValueSet(w http.ResponseWriter, r *http.Request) {
	var input valueSetInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, values, err := validateValueSetInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.CreateValueSet(r.Context(), title, description, values)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/value-sets/"+item.ID)
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateValueSet(w http.ResponseWriter, r *http.Request) {
	var input valueSetInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, values, err := validateValueSetInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.UpdateValueSet(r.Context(), r.PathValue("id"), title, description, values)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteValueSet(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeleteValueSet(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	writeNoContent(w)
}

func validateValueSetInput(input valueSetInput) (string, string, []string, error) {
	title, err := validate.Title(input.Title)
	if err != nil {
		return "", "", nil, err
	}
	description, err := validate.Description(input.Description)
	if err != nil {
		return "", "", nil, err
	}
	values, err := validate.ValueSetValues(input.Values)
	if err != nil {
		return "", "", nil, err
	}
	return title, description, values, nil
}

// ---------- steps ----------

func (s *Server) handleListSteps(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListSteps(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, search.Steps(queryParam(r, "q"), items))
}

func (s *Server) handleGetStep(w http.ResponseWriter, r *http.Request) {
	step, err := s.store.GetStep(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, step)
}

func (s *Server) handleCreateStep(w http.ResponseWriter, r *http.Request) {
	var input stepInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, body, expected, err := validateStep(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	step, err := s.store.CreateStep(r.Context(), title, description, body, expected)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/steps/"+step.ID)
	writeJSON(w, http.StatusCreated, step)
}

func (s *Server) handleUpdateStep(w http.ResponseWriter, r *http.Request) {
	var input stepInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, body, expected, err := validateStep(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	step, err := s.store.UpdateStep(r.Context(), r.PathValue("id"), title, description, body, expected)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, step)
}

func (s *Server) handleDeleteStep(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeleteStep(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	writeNoContent(w)
}

func validateStep(input stepInput) (title, description, body, expected string, err error) {
	title, err = validate.Title(input.Title)
	if err != nil {
		return "", "", "", "", err
	}
	description, err = validate.Description(input.Description)
	if err != nil {
		return "", "", "", "", err
	}
	body, err = validate.Body(input.Body)
	if err != nil {
		return "", "", "", "", err
	}
	expected, err = validate.Expected(input.Expected)
	if err != nil {
		return "", "", "", "", err
	}
	return title, description, body, expected, nil
}

// ---------- test cases ----------

func (s *Server) handleListCases(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListCases(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, search.Cases(queryParam(r, "q"), items))
}

func (s *Server) handleGetCase(w http.ResponseWriter, r *http.Request) {
	item, err := s.store.GetCase(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleCreateCase(w http.ResponseWriter, r *http.Request) {
	var input caseInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validateCaseInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.CreateCase(r.Context(), title, description, vars, input.DedupeRepeated, toCaseItems(input.Items))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/cases/"+item.ID)
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateCase(w http.ResponseWriter, r *http.Request) {
	var input caseInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validateCaseInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.UpdateCase(r.Context(), r.PathValue("id"), title, description, vars, input.DedupeRepeated, toCaseItems(input.Items))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteCase(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeleteCase(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	writeNoContent(w)
}

func validateCaseInput(input caseInput) (string, string, map[string]string, error) {
	title, err := validate.Title(input.Title)
	if err != nil {
		return "", "", nil, err
	}
	description, err := validate.Description(input.Description)
	if err != nil {
		return "", "", nil, err
	}
	vars, err := validate.Variables(input.Variables)
	if err != nil {
		return "", "", nil, err
	}
	if err := validate.Items(len(input.Items)); err != nil {
		return "", "", nil, err
	}
	return title, description, vars, nil
}

func toCaseItems(inputs []caseItemInput) []model.CaseItem {
	items := make([]model.CaseItem, 0, len(inputs))
	for _, input := range inputs {
		items = append(items, model.CaseItem{Type: input.Type, RefID: input.RefID})
	}
	return items
}

// ---------- test suites ----------

func (s *Server) handleListSuites(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListSuites(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, search.Suites(queryParam(r, "q"), items))
}

func (s *Server) handleGetSuite(w http.ResponseWriter, r *http.Request) {
	item, err := s.store.GetSuite(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleCreateSuite(w http.ResponseWriter, r *http.Request) {
	var input suiteInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validateSuiteInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.CreateSuite(r.Context(), title, description, vars, input.CaseIDs)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/suites/"+item.ID)
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateSuite(w http.ResponseWriter, r *http.Request) {
	var input suiteInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validateSuiteInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.UpdateSuite(r.Context(), r.PathValue("id"), title, description, vars, input.CaseIDs)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteSuite(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeleteSuite(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	writeNoContent(w)
}

func validateSuiteInput(input suiteInput) (string, string, map[string]string, error) {
	title, err := validate.Title(input.Title)
	if err != nil {
		return "", "", nil, err
	}
	description, err := validate.Description(input.Description)
	if err != nil {
		return "", "", nil, err
	}
	vars, err := validate.Variables(input.Variables)
	if err != nil {
		return "", "", nil, err
	}
	if err := validate.Items(len(input.CaseIDs)); err != nil {
		return "", "", nil, err
	}
	return title, description, vars, nil
}

// ---------- test plans ----------

func (s *Server) handleListPlans(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListPlans(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, search.Plans(queryParam(r, "q"), items))
}

func (s *Server) handleGetPlan(w http.ResponseWriter, r *http.Request) {
	item, err := s.store.GetPlan(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleCreatePlan(w http.ResponseWriter, r *http.Request) {
	var input planInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validatePlanInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.CreatePlan(r.Context(), title, description, vars, toPlanEntries(input.Entries))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Location", "/api/plans/"+item.ID)
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdatePlan(w http.ResponseWriter, r *http.Request) {
	var input planInput
	if !s.decodeJSON(w, r, &input) {
		return
	}
	title, description, vars, err := validatePlanInput(input)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	item, err := s.store.UpdatePlan(r.Context(), r.PathValue("id"), title, description, vars, toPlanEntries(input.Entries))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeletePlan(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeletePlan(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	writeNoContent(w)
}

func (s *Server) handleRenderPlan(w http.ResponseWriter, r *http.Request) {
	item, err := s.renderer.RenderPlan(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleRenderCase(w http.ResponseWriter, r *http.Request) {
	item, err := s.renderer.RenderCase(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleRenderSuite(w http.ResponseWriter, r *http.Request) {
	item, err := s.renderer.RenderSuite(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func validatePlanInput(input planInput) (string, string, map[string]string, error) {
	title, err := validate.Title(input.Title)
	if err != nil {
		return "", "", nil, err
	}
	description, err := validate.Description(input.Description)
	if err != nil {
		return "", "", nil, err
	}
	vars, err := validate.Variables(input.Variables)
	if err != nil {
		return "", "", nil, err
	}
	if err := validate.Entries(len(input.Entries)); err != nil {
		return "", "", nil, err
	}
	return title, description, vars, nil
}

func toPlanEntries(inputs []planEntryInput) []model.PlanEntry {
	entries := make([]model.PlanEntry, 0, len(inputs))
	for _, input := range inputs {
		entries = append(entries, model.PlanEntry{Type: input.Type, RefID: input.RefID})
	}
	return entries
}

// ---------- global endpoints ----------

func (s *Server) handleStats(w http.ResponseWriter, r *http.Request) {
	stats, err := s.store.Stats(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// handleSearch returns up to limit (default 20, max 100) fuzzy hits per entity
// type. The quick switcher requests all categories at once and only displays
// the tab the user selected.
func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := queryParam(r, "q")
	limit := 20
	if raw := queryParam(r, "limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			limit = parsed
		}
	}
	if limit < 1 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	// Four collections are independent. Fetching them in parallel keeps the
	// type-ahead palette responsive; each request uses its own Neo4j session.
	type payload struct {
		steps  []model.Step
		cases  []model.CaseSummary
		suites []model.SuiteSummary
		plans  []model.PlanSummary
	}
	var data payload
	var wg sync.WaitGroup
	errCh := make(chan error, 4)
	run := func(fn func() error) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := fn(); err != nil {
				errCh <- err
			}
		}()
	}
	run(func() (err error) {
		data.steps, err = s.store.ListSteps(r.Context())
		return err
	})
	run(func() (err error) {
		data.cases, err = s.store.ListCases(r.Context())
		return err
	})
	run(func() (err error) {
		data.suites, err = s.store.ListSuites(r.Context())
		return err
	})
	run(func() (err error) {
		data.plans, err = s.store.ListPlans(r.Context())
		return err
	})
	wg.Wait()
	close(errCh)
	var firstErr error
	for err := range errCh {
		if firstErr == nil {
			firstErr = err
		}
	}
	if firstErr != nil {
		if r.Context().Err() != nil {
			s.fail(w, r, r.Context().Err())
			return
		}
		s.fail(w, r, firstErr)
		return
	}
	result := model.SearchResult{
		Steps:  limitItems(search.Steps(q, data.steps), limit),
		Cases:  limitItems(search.Cases(q, data.cases), limit),
		Suites: limitItems(search.Suites(q, data.suites), limit),
		Plans:  limitItems(search.Plans(q, data.plans), limit),
	}
	writeJSON(w, http.StatusOK, result)
}

func limitItems[T any](items []T, limit int) []T {
	if len(items) <= limit {
		return items
	}
	return items[:limit]
}
