package store

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/model"
	"flexycases/internal/validate"
)

// Export returns a complete portable snapshot of the library. It intentionally
// omits derived counters and summaries; those are rebuilt during restore.
func (s *Store) Export(ctx context.Context) (*model.Backup, error) {
	backup := &model.Backup{
		Format:     model.BackupFormat,
		Version:    model.BackupVersion,
		ExportedAt: time.Now().UTC().Format(time.RFC3339Nano),
		Steps:      []model.BackupStep{},
		Cases:      []model.BackupCase{},
		Suites:     []model.BackupSuite{},
		Plans:      []model.BackupPlan{},
		ValueSets:  []model.BackupValueSet{},
	}

	steps, err := s.ListSteps(ctx)
	if err != nil {
		return nil, fmt.Errorf("export steps: %w", err)
	}
	for _, step := range steps {
		backup.Steps = append(backup.Steps, model.BackupStep{
			ID: step.ID, Title: step.Title, Description: step.Description,
			Body: step.Body, Expected: step.Expected,
			CreatedAt: step.CreatedAt, UpdatedAt: step.UpdatedAt,
		})
	}

	valueSets, err := s.ListValueSets(ctx, "")
	if err != nil {
		return nil, fmt.Errorf("export value sets: %w", err)
	}
	for _, set := range valueSets {
		backup.ValueSets = append(backup.ValueSets, model.BackupValueSet{
			ID: set.ID, Title: set.Title, Description: set.Description,
			Values: set.Values, CreatedAt: set.CreatedAt, UpdatedAt: set.UpdatedAt,
		})
	}

	caseSummaries, err := s.ListCases(ctx)
	if err != nil {
		return nil, fmt.Errorf("export cases: %w", err)
	}
	for _, summary := range caseSummaries {
		testCase, err := s.GetCase(ctx, summary.ID)
		if err != nil {
			return nil, fmt.Errorf("export case %s: %w", summary.ID, err)
		}
		entry := model.BackupCase{
			ID: testCase.ID, Title: testCase.Title, Description: testCase.Description,
			Variables: testCase.Variables, DedupeRepeated: testCase.DedupeRepeated,
			Items:     make([]model.BackupCaseItem, 0, len(testCase.Items)),
			CreatedAt: testCase.CreatedAt, UpdatedAt: testCase.UpdatedAt,
		}
		for _, item := range testCase.Items {
			entry.Items = append(entry.Items, model.BackupCaseItem{Type: item.Type, RefID: item.RefID})
		}
		backup.Cases = append(backup.Cases, entry)
	}

	suiteSummaries, err := s.ListSuites(ctx)
	if err != nil {
		return nil, fmt.Errorf("export suites: %w", err)
	}
	for _, summary := range suiteSummaries {
		suite, err := s.GetSuite(ctx, summary.ID)
		if err != nil {
			return nil, fmt.Errorf("export suite %s: %w", summary.ID, err)
		}
		entry := model.BackupSuite{
			ID: suite.ID, Title: suite.Title, Description: suite.Description,
			Variables: suite.Variables, CaseIDs: make([]string, 0, len(suite.Cases)),
			CreatedAt: suite.CreatedAt, UpdatedAt: suite.UpdatedAt,
		}
		for _, item := range suite.Cases {
			entry.CaseIDs = append(entry.CaseIDs, item.ID)
		}
		backup.Suites = append(backup.Suites, entry)
	}

	planSummaries, err := s.ListPlans(ctx)
	if err != nil {
		return nil, fmt.Errorf("export plans: %w", err)
	}
	for _, summary := range planSummaries {
		plan, err := s.GetPlan(ctx, summary.ID)
		if err != nil {
			return nil, fmt.Errorf("export plan %s: %w", summary.ID, err)
		}
		entry := model.BackupPlan{
			ID: plan.ID, Title: plan.Title, Description: plan.Description,
			Variables: plan.Variables, Entries: make([]model.BackupPlanEntry, 0, len(plan.Entries)),
			CreatedAt: plan.CreatedAt, UpdatedAt: plan.UpdatedAt,
		}
		for _, item := range plan.Entries {
			entry.Entries = append(entry.Entries, model.BackupPlanEntry{Type: item.Type, RefID: item.RefID})
		}
		backup.Plans = append(backup.Plans, entry)
	}

	sortBackup(backup)
	return backup, nil
}

func sortBackup(backup *model.Backup) {
	key := func(title, id string) string { return strings.ToLower(title) + "\x00" + id }
	sort.Slice(backup.Steps, func(i, j int) bool {
		return key(backup.Steps[i].Title, backup.Steps[i].ID) < key(backup.Steps[j].Title, backup.Steps[j].ID)
	})
	sort.Slice(backup.Cases, func(i, j int) bool {
		return key(backup.Cases[i].Title, backup.Cases[i].ID) < key(backup.Cases[j].Title, backup.Cases[j].ID)
	})
	sort.Slice(backup.Suites, func(i, j int) bool {
		return key(backup.Suites[i].Title, backup.Suites[i].ID) < key(backup.Suites[j].Title, backup.Suites[j].ID)
	})
	sort.Slice(backup.Plans, func(i, j int) bool {
		return key(backup.Plans[i].Title, backup.Plans[i].ID) < key(backup.Plans[j].Title, backup.Plans[j].ID)
	})
	sort.Slice(backup.ValueSets, func(i, j int) bool {
		return key(backup.ValueSets[i].Title, backup.ValueSets[i].ID) < key(backup.ValueSets[j].Title, backup.ValueSets[j].ID)
	})
}

// Restore validates a backup and atomically replaces all flexycases nodes with
// its contents. A malformed backup is rejected before anything is deleted.
func (s *Store) Restore(ctx context.Context, backup *model.Backup) error {
	if backup == nil {
		return &InvalidError{Message: "Пустой файл резервной копии"}
	}
	if backup.Format != model.BackupFormat {
		return &InvalidError{Message: "Неизвестный формат резервной копии"}
	}
	if backup.Version != model.BackupVersion {
		return &InvalidError{Message: fmt.Sprintf("Неподдерживаемая версия резервной копии: %d", backup.Version)}
	}
	prepared, err := prepareRestore(backup)
	if err != nil {
		return err
	}
	_, err = executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		if _, err := tx.Run(ctx, `
			MATCH (n)
			WHERE n:Step OR n:TestCase OR n:TestSuite OR n:TestPlan OR n:ValueSet
			DETACH DELETE n`, nil); err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			UNWIND $rows AS row
			CREATE (:Step {
				id: row.id, title: row.title, description: row.description,
				body: row.body, expected: row.expected,
				createdAt: row.createdAt, updatedAt: row.updatedAt
			})`, map[string]any{"rows": prepared.steps}); err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			UNWIND $rows AS row
			CREATE (:TestCase {
				id: row.id, title: row.title, description: row.description,
				variables: row.variables, dedupeRepeated: row.dedupeRepeated,
				createdAt: row.createdAt, updatedAt: row.updatedAt
			})`, map[string]any{"rows": prepared.cases}); err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			UNWIND $rows AS row
			CREATE (:TestSuite {
				id: row.id, title: row.title, description: row.description,
				variables: row.variables, createdAt: row.createdAt, updatedAt: row.updatedAt
			})`, map[string]any{"rows": prepared.suites}); err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			UNWIND $rows AS row
			CREATE (:TestPlan {
				id: row.id, title: row.title, description: row.description,
				variables: row.variables, createdAt: row.createdAt, updatedAt: row.updatedAt
			})`, map[string]any{"rows": prepared.plans}); err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			UNWIND $rows AS row
			CREATE (:ValueSet {
				id: row.id, title: row.title, description: row.description,
				values: row.values, createdAt: row.createdAt, updatedAt: row.updatedAt
			})`, map[string]any{"rows": prepared.valueSets}); err != nil {
			return struct{}{}, err
		}
		for _, rel := range prepared.relations {
			if len(rel.rows) == 0 {
				continue
			}
			if _, err := tx.Run(ctx, rel.query, map[string]any{"rows": rel.rows}); err != nil {
				return struct{}{}, err
			}
		}
		return struct{}{}, nil
	})
	return err
}

type restoreData struct {
	steps     []map[string]any
	cases     []map[string]any
	suites    []map[string]any
	plans     []map[string]any
	valueSets []map[string]any
	relations []restoreRelation
}

type restoreRelation struct {
	query string
	rows  []map[string]any
}

func prepareRestore(backup *model.Backup) (*restoreData, error) {
	prepared := &restoreData{
		steps: []map[string]any{}, cases: []map[string]any{}, suites: []map[string]any{},
		plans: []map[string]any{}, valueSets: []map[string]any{},
	}
	now := now()

	stepIDs := map[string]struct{}{}
	for _, step := range backup.Steps {
		if err := uniqueID("шаг", step.ID, stepIDs); err != nil {
			return nil, err
		}
		title, err := validate.Title(step.Title)
		if err != nil {
			return nil, err
		}
		description, err := validate.Description(step.Description)
		if err != nil {
			return nil, err
		}
		body, err := validate.Body(step.Body)
		if err != nil {
			return nil, err
		}
		expected, err := validate.Expected(step.Expected)
		if err != nil {
			return nil, err
		}
		prepared.steps = append(prepared.steps, map[string]any{
			"id": step.ID, "title": title, "description": description, "body": body, "expected": expected,
			"createdAt": stamp(step.CreatedAt, now), "updatedAt": stamp(step.UpdatedAt, now),
		})
	}

	caseIDs := map[string]struct{}{}
	adjacency := map[string][]string{}
	encodedCases := make([]map[string]any, 0, len(backup.Cases))
	itemList := make([]map[string]any, 0)
	for _, testCase := range backup.Cases {
		if err := uniqueID("тест-кейс", testCase.ID, caseIDs); err != nil {
			return nil, err
		}
		title, err := validate.Title(testCase.Title)
		if err != nil {
			return nil, err
		}
		description, err := validate.Description(testCase.Description)
		if err != nil {
			return nil, err
		}
		vars, err := validate.Variables(testCase.Variables)
		if err != nil {
			return nil, err
		}
		if err := validate.Items(len(testCase.Items)); err != nil {
			return nil, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return nil, err
		}
		encodedCases = append(encodedCases, map[string]any{
			"id": testCase.ID, "title": title, "description": description, "variables": encoded,
			"dedupeRepeated": testCase.DedupeRepeated,
			"createdAt":      stamp(testCase.CreatedAt, now), "updatedAt": stamp(testCase.UpdatedAt, now),
		})
		for i, item := range testCase.Items {
			itemList = append(itemList, map[string]any{"parent": testCase.ID, "type": item.Type, "child": item.RefID, "position": i})
			if item.Type == model.ItemCase {
				adjacency[testCase.ID] = append(adjacency[testCase.ID], item.RefID)
			}
		}
	}
	suiteIDs := map[string]struct{}{}
	for _, suite := range backup.Suites {
		if err := uniqueID("тест-сьют", suite.ID, suiteIDs); err != nil {
			return nil, err
		}
		title, err := validate.Title(suite.Title)
		if err != nil {
			return nil, err
		}
		description, err := validate.Description(suite.Description)
		if err != nil {
			return nil, err
		}
		vars, err := validate.Variables(suite.Variables)
		if err != nil {
			return nil, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return nil, err
		}
		prepared.suites = append(prepared.suites, map[string]any{
			"id": suite.ID, "title": title, "description": description, "variables": encoded,
			"createdAt": stamp(suite.CreatedAt, now), "updatedAt": stamp(suite.UpdatedAt, now),
		})
	}
	planIDs := map[string]struct{}{}
	for _, plan := range backup.Plans {
		if err := uniqueID("тест-план", plan.ID, planIDs); err != nil {
			return nil, err
		}
		title, err := validate.Title(plan.Title)
		if err != nil {
			return nil, err
		}
		description, err := validate.Description(plan.Description)
		if err != nil {
			return nil, err
		}
		vars, err := validate.Variables(plan.Variables)
		if err != nil {
			return nil, err
		}
		if err := validate.Entries(len(plan.Entries)); err != nil {
			return nil, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return nil, err
		}
		prepared.plans = append(prepared.plans, map[string]any{
			"id": plan.ID, "title": title, "description": description, "variables": encoded,
			"createdAt": stamp(plan.CreatedAt, now), "updatedAt": stamp(plan.UpdatedAt, now),
		})
	}
	valueSetIDs := map[string]struct{}{}
	for _, set := range backup.ValueSets {
		if err := uniqueID("набор значений", set.ID, valueSetIDs); err != nil {
			return nil, err
		}
		title, err := validate.Title(set.Title)
		if err != nil {
			return nil, err
		}
		description, err := validate.Description(set.Description)
		if err != nil {
			return nil, err
		}
		values, err := validate.ValueSetValues(set.Values)
		if err != nil {
			return nil, err
		}
		encoded, err := encodeStringList(values)
		if err != nil {
			return nil, err
		}
		prepared.valueSets = append(prepared.valueSets, map[string]any{
			"id": set.ID, "title": title, "description": description, "values": encoded,
			"createdAt": stamp(set.CreatedAt, now), "updatedAt": stamp(set.UpdatedAt, now),
		})
	}

	// Validate references and nested-case cycles against the backup graph.
	refs := referenceData{stepIDs: stepIDs, caseIDs: caseIDs, suiteIDs: suiteIDs, adjacency: adjacency}
	for _, testCase := range backup.Cases {
		items := make([]model.CaseItem, 0, len(testCase.Items))
		for _, item := range testCase.Items {
			items = append(items, model.CaseItem{Type: item.Type, RefID: item.RefID})
		}
		if err := validateCaseItems(testCase.ID, items, refs); err != nil {
			return nil, err
		}
	}
	prepared.cases = encodedCases
	prepared.relations = []restoreRelation{
		{query: `
			UNWIND $rows AS row
			MATCH (c:TestCase {id: row.parent}), (s:Step {id: row.child})
			WHERE row.type = 'step'
			CREATE (c)-[:CONTAINS {position: row.position}]->(s)`, rows: filterItems(itemList, model.ItemStep)},
		{query: `
			UNWIND $rows AS row
			MATCH (p:TestCase {id: row.parent}), (c:TestCase {id: row.child})
			WHERE row.type = 'case'
			CREATE (p)-[:INCLUDES_CASE {position: row.position}]->(c)`, rows: filterItems(itemList, model.ItemCase)},
	}
	// Suite cases.
	suiteCases := make([]map[string]any, 0)
	for _, suite := range backup.Suites {
		for position, caseID := range suite.CaseIDs {
			if _, ok := caseIDs[caseID]; !ok {
				return nil, &InvalidError{Message: "Тест-кейс не найден в сьюте: " + caseID}
			}
			suiteCases = append(suiteCases, map[string]any{"parent": suite.ID, "child": caseID, "position": position})
		}
	}
	prepared.relations = append(prepared.relations, restoreRelation{query: `
		UNWIND $rows AS row
		MATCH (su:TestSuite {id: row.parent}), (c:TestCase {id: row.child})
		CREATE (su)-[:CONTAINS_CASE {position: row.position}]->(c)`, rows: suiteCases})

	// Plan entries: suites and direct cases keep their original positions.
	planSuites := make([]map[string]any, 0)
	planCases := make([]map[string]any, 0)
	for _, plan := range backup.Plans {
		for position, entry := range plan.Entries {
			switch entry.Type {
			case model.EntrySuite:
				if _, ok := suiteIDs[entry.RefID]; !ok {
					return nil, &InvalidError{Message: "Тест-сьют не найден в плане: " + entry.RefID}
				}
				planSuites = append(planSuites, map[string]any{"parent": plan.ID, "child": entry.RefID, "position": position})
			case model.EntryCase:
				if _, ok := caseIDs[entry.RefID]; !ok {
					return nil, &InvalidError{Message: "Тест-кейс не найден в плане: " + entry.RefID}
				}
				planCases = append(planCases, map[string]any{"parent": plan.ID, "child": entry.RefID, "position": position})
			default:
				return nil, &InvalidError{Message: "Неизвестный тип записи плана: " + entry.Type}
			}
		}
	}
	prepared.relations = append(prepared.relations,
		restoreRelation{query: `
			UNWIND $rows AS row
			MATCH (p:TestPlan {id: row.parent}), (su:TestSuite {id: row.child})
			CREATE (p)-[:CONTAINS_SUITE {position: row.position}]->(su)`, rows: planSuites},
		restoreRelation{query: `
			UNWIND $rows AS row
			MATCH (p:TestPlan {id: row.parent}), (c:TestCase {id: row.child})
			CREATE (p)-[:CONTAINS_CASE {position: row.position}]->(c)`, rows: planCases},
	)
	return prepared, nil
}

func uniqueID(kind, id string, seen map[string]struct{}) error {
	if strings.TrimSpace(id) == "" {
		return &InvalidError{Message: "Пустой ID в резервной копии для: " + kind}
	}
	if _, exists := seen[id]; exists {
		return &InvalidError{Message: "Повторяющийся ID в резервной копии: " + id}
	}
	seen[id] = struct{}{}
	return nil
}

func stamp(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func filterItems(rows []map[string]any, kind string) []map[string]any {
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		if row["type"] == kind {
			out = append(out, row)
		}
	}
	return out
}
