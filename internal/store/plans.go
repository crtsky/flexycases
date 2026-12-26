package store

import (
	"context"
	"sort"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/idgen"
	"flexycases/internal/model"
)

// ListPlans returns test plan cards with entry and expanded case counts.
func (s *Store) ListPlans(ctx context.Context) ([]model.PlanSummary, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) ([]model.PlanSummary, error) {
		result, err := tx.Run(ctx, `
			MATCH (p:TestPlan)
			CALL {
				WITH p
				OPTIONAL MATCH (p)-[rs:CONTAINS_SUITE]->(s:TestSuite)
				OPTIONAL MATCH (s)-[:CONTAINS_CASE]->(sc:TestCase)
				RETURN count(DISTINCT rs) AS suiteRefs, count(sc) AS suiteCases
			}
			CALL {
				WITH p
				OPTIONAL MATCH (p)-[rc:CONTAINS_CASE]->(c:TestCase)
				RETURN count(rc) AS directCases
			}
			RETURN p, suiteRefs, suiteCases, directCases
			ORDER BY p.updatedAt DESC`, nil)
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]model.PlanSummary, 0, len(records))
		for _, record := range records {
			node, err := nodeColumn(record, "p")
			if err != nil {
				return nil, err
			}
			suiteRefs, _ := record.Get("suiteRefs")
			suiteCases, _ := record.Get("suiteCases")
			directCases, _ := record.Get("directCases")
			entryCount := int64ToInt(suiteRefs) + int64ToInt(directCases)
			caseCount := int64ToInt(suiteCases) + int64ToInt(directCases)
			out = append(out, planSummaryFromNode(node, entryCount, caseCount))
		}
		return out, nil
	})
}

// GetPlan returns a plan with ordered suite and case entries.
func (s *Store) GetPlan(ctx context.Context, id string) (*model.Plan, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Plan, error) {
		result, err := tx.Run(ctx, "MATCH (p:TestPlan {id: $id}) RETURN p", map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		if len(records) == 0 {
			return nil, ErrNotFound
		}
		node, err := nodeColumn(records[0], "p")
		if err != nil {
			return nil, err
		}
		vars, err := variablesFromNode(node)
		if err != nil {
			return nil, err
		}
		out := &model.Plan{
			ID:          stringProp(node.Props, "id"),
			Title:       stringProp(node.Props, "title"),
			Description: stringProp(node.Props, "description"),
			Variables:   vars,
			Entries:     []model.PlanEntry{},
			CreatedAt:   stringProp(node.Props, "createdAt"),
			UpdatedAt:   stringProp(node.Props, "updatedAt"),
		}

		type positionedSuite struct {
			position int
			id       string
		}
		type positionedCase struct {
			position int
			id       string
		}
		var suiteRefs []positionedSuite
		var suiteIDs []string
		suiteResult, err := tx.Run(ctx, `
			MATCH (p:TestPlan {id: $id})-[r:CONTAINS_SUITE]->(s:TestSuite)
			RETURN s.id AS id, r.position AS position`, map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		suiteRecords, err := suiteResult.Collect(ctx)
		if err != nil {
			return nil, err
		}
		for _, record := range suiteRecords {
			suiteID, _ := record.Get("id")
			position, _ := record.Get("position")
			suiteRefs = append(suiteRefs, positionedSuite{position: validPosition(position), id: toString(suiteID)})
			suiteIDs = append(suiteIDs, toString(suiteID))
		}

		var caseRefs []positionedCase
		var caseIDs []string
		caseResult, err := tx.Run(ctx, `
			MATCH (p:TestPlan {id: $id})-[r:CONTAINS_CASE]->(c:TestCase)
			RETURN c.id AS id, r.position AS position`, map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		caseRecords, err := caseResult.Collect(ctx)
		if err != nil {
			return nil, err
		}
		for _, record := range caseRecords {
			caseID, _ := record.Get("id")
			position, _ := record.Get("position")
			caseRefs = append(caseRefs, positionedCase{position: validPosition(position), id: toString(caseID)})
			caseIDs = append(caseIDs, toString(caseID))
		}

		suiteSummaries, err := suiteSummariesForIDs(ctx, tx, suiteIDs)
		if err != nil {
			return nil, err
		}
		caseSummaries, err := caseSummariesForIDs(ctx, tx, caseIDs)
		if err != nil {
			return nil, err
		}
		suiteByID := make(map[string]model.SuiteSummary, len(suiteSummaries))
		for _, summary := range suiteSummaries {
			suiteByID[summary.ID] = summary
		}
		caseByID := make(map[string]model.CaseSummary, len(caseSummaries))
		for _, summary := range caseSummaries {
			caseByID[summary.ID] = summary
		}

		type positionedEntry struct {
			position int
			entry    model.PlanEntry
		}
		positioned := make([]positionedEntry, 0, len(suiteRefs)+len(caseRefs))
		for _, ref := range suiteRefs {
			summary, ok := suiteByID[ref.id]
			if !ok {
				continue
			}
			positioned = append(positioned, positionedEntry{
				position: ref.position,
				entry: model.PlanEntry{
					Type:  model.EntrySuite,
					RefID: ref.id,
					Suite: &summary,
				},
			})
		}
		for _, ref := range caseRefs {
			summary, ok := caseByID[ref.id]
			if !ok {
				continue
			}
			positioned = append(positioned, positionedEntry{
				position: ref.position,
				entry: model.PlanEntry{
					Type:  model.EntryCase,
					RefID: ref.id,
					Case:  &summary,
				},
			})
		}
		sort.SliceStable(positioned, func(i, j int) bool { return positioned[i].position < positioned[j].position })
		for _, entry := range positioned {
			out.Entries = append(out.Entries, entry.entry)
			switch entry.entry.Type {
			case model.EntrySuite:
				if entry.entry.Suite != nil {
					out.CaseCount += entry.entry.Suite.CaseCount
				}
			case model.EntryCase:
				out.CaseCount++
			}
		}
		out.EntryCount = len(out.Entries)
		return out, nil
	})
}

// CreatePlan creates a test plan with ordered entries.
func (s *Store) CreatePlan(ctx context.Context, title, description string, vars map[string]string, entries []model.PlanEntry) (*model.Plan, error) {
	id, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (string, error) {
		refs, err := loadReferenceData(ctx, tx)
		if err != nil {
			return "", err
		}
		if err := validatePlanEntries(entries, refs); err != nil {
			return "", err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return "", err
		}
		now := now()
		planID := idgen.New()
		result, err := tx.Run(ctx, `
			CREATE (p:TestPlan {
				id: $id, title: $title, description: $description, variables: $variables,
				createdAt: $now, updatedAt: $now
			})
			RETURN p`, map[string]any{
			"id": planID, "title": title, "description": description, "variables": encoded, "now": now,
		})
		if err != nil {
			return "", err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return "", err
		}
		if record == nil {
			return "", ErrNotFound
		}
		if err := replacePlanEntries(ctx, tx, planID, entries); err != nil {
			return "", err
		}
		return planID, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetPlan(ctx, id)
}

// UpdatePlan replaces editable fields and ordered plan entries.
func (s *Store) UpdatePlan(ctx context.Context, id, title, description string, vars map[string]string, entries []model.PlanEntry) (*model.Plan, error) {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, "MATCH (p:TestPlan {id: $id}) RETURN p", map[string]any{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return struct{}{}, err
		}
		if record == nil {
			return struct{}{}, ErrNotFound
		}
		refs, err := loadReferenceData(ctx, tx)
		if err != nil {
			return struct{}{}, err
		}
		if err := validatePlanEntries(entries, refs); err != nil {
			return struct{}{}, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			MATCH (p:TestPlan {id: $id})
			SET p.title = $title, p.description = $description, p.variables = $variables, p.updatedAt = $now`,
			map[string]any{
				"id": id, "title": title, "description": description, "variables": encoded, "now": now(),
			}); err != nil {
			return struct{}{}, err
		}
		if err := replacePlanEntries(ctx, tx, id, entries); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetPlan(ctx, id)
}

// DeletePlan removes a plan. Plans own only their entry relationships, so
// deletion is always allowed.
func (s *Store) DeletePlan(ctx context.Context, id string) error {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, "MATCH (p:TestPlan {id: $id}) RETURN p", map[string]any{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return struct{}{}, err
		}
		if record == nil {
			return struct{}{}, ErrNotFound
		}
		if _, err := tx.Run(ctx, "MATCH (p:TestPlan {id: $id}) DETACH DELETE p", map[string]any{"id": id}); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	return err
}

func validatePlanEntries(entries []model.PlanEntry, refs referenceData) error {
	for _, entry := range entries {
		switch entry.Type {
		case model.EntrySuite:
			if entry.RefID == "" {
				return &InvalidError{Message: "Не указан тест-сьют"}
			}
			if _, ok := refs.suiteIDs[entry.RefID]; !ok {
				return &InvalidError{Message: "Тест-сьют не найден: " + entry.RefID}
			}
		case model.EntryCase:
			if entry.RefID == "" {
				return &InvalidError{Message: "Не указан тест-кейс"}
			}
			if _, ok := refs.caseIDs[entry.RefID]; !ok {
				return &InvalidError{Message: "Тест-кейс не найден: " + entry.RefID}
			}
		default:
			return &InvalidError{Message: "Неизвестный тип элемента тест-плана: " + entry.Type}
		}
	}
	return nil
}

func replacePlanEntries(ctx context.Context, tx neo4j.ManagedTransaction, planID string, entries []model.PlanEntry) error {
	if _, err := tx.Run(ctx, `
		MATCH (p:TestPlan {id: $id})-[r:CONTAINS_SUITE|CONTAINS_CASE]->()
		DELETE r`, map[string]any{"id": planID}); err != nil {
		return err
	}
	suites := make([]map[string]any, 0, len(entries))
	cases := make([]map[string]any, 0, len(entries))
	for position, entry := range entries {
		switch entry.Type {
		case model.EntrySuite:
			suites = append(suites, map[string]any{"refId": entry.RefID, "position": position})
		case model.EntryCase:
			cases = append(cases, map[string]any{"refId": entry.RefID, "position": position})
		}
	}
	if _, err := tx.Run(ctx, `
		MATCH (p:TestPlan {id: $id})
		UNWIND $items AS item
		MATCH (s:TestSuite {id: item.refId})
		CREATE (p)-[:CONTAINS_SUITE {position: item.position}]->(s)`,
		map[string]any{"id": planID, "items": suites}); err != nil {
		return err
	}
	if _, err := tx.Run(ctx, `
		MATCH (p:TestPlan {id: $id})
		UNWIND $items AS item
		MATCH (c:TestCase {id: item.refId})
		CREATE (p)-[:CONTAINS_CASE {position: item.position}]->(c)`,
		map[string]any{"id": planID, "items": cases}); err != nil {
		return err
	}
	return nil
}

// suiteSummariesForIDs fetches lightweight suite cards for known IDs while
// preserving input order.
func suiteSummariesForIDs(ctx context.Context, tx neo4j.ManagedTransaction, ids []string) ([]model.SuiteSummary, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	result, err := tx.Run(ctx, `
		MATCH (s:TestSuite)
		WHERE s.id IN $ids
		OPTIONAL MATCH (s)-[rc:CONTAINS_CASE]->(:TestCase)
		WITH s, count(rc) AS caseCount
		OPTIONAL MATCH (p:TestPlan)-[rp:CONTAINS_SUITE]->(s)
		RETURN s, caseCount, count(DISTINCT p) AS planCount`, map[string]any{"ids": ids})
	if err != nil {
		return nil, err
	}
	records, err := result.Collect(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]model.SuiteSummary, len(records))
	for _, record := range records {
		node, err := nodeColumn(record, "s")
		if err != nil {
			return nil, err
		}
		cases, _ := record.Get("caseCount")
		plans, _ := record.Get("planCount")
		summary := suiteSummaryFromNode(node, int64ToInt(cases), int64ToInt(plans))
		byID[summary.ID] = summary
	}
	out := make([]model.SuiteSummary, 0, len(ids))
	for _, id := range ids {
		if summary, ok := byID[id]; ok {
			out = append(out, summary)
		}
	}
	return out, nil
}
